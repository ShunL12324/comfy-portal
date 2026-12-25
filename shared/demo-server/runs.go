package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"hash/fnv"
	"io"
	"log"
	"math"
	"path"
	"slices"
	"strings"
	"time"
)

const (
	mostWaiting = 24
	keptRuns    = 200
	keptResults = 600
)

// run is one prompt on its way through the queue.
type run struct {
	id, client string
	number     int
	plan       *plan
	stop       chan struct{} // closed when somebody stops it
	stopped    bool
	begun      time.Time
	now        map[string]any // the last progress, for a client that comes back
}

// result is a file this server says it has made. It is drawn when somebody asks for it, so none is stored.
type result struct {
	picture       *picture
	clip          string
	input         string  // a file of the input folder that comes back
	graded        bool    // … in another light
	grow          float64 // … larger or smaller
	width, height int
}

type finished struct {
	number  int
	outputs map[string]any
	status  map[string]any
}

func newID() string {
	var b [16]byte
	_, _ = rand.Read(b[:])
	b[6], b[8] = b[6]&0x0F|0x40, b[8]&0x3F|0x80
	return fmt.Sprintf("%x-%x-%x-%x-%x", b[:4], b[4:6], b[6:8], b[8:10], b[10:])
}

// enqueue adds a prompt at the end. It is false when the queue is full.
func (d *demo) enqueue(id, client string, p *plan) (*run, bool) {
	d.mu.Lock()
	if len(d.waiting) >= mostWaiting {
		d.mu.Unlock()
		return nil, false
	}
	d.count++
	r := &run{id: id, client: client, number: d.count, plan: p, stop: make(chan struct{})}
	d.waiting = append(d.waiting, r)
	d.mu.Unlock()
	d.tellQueue()
	select {
	case d.wake <- struct{}{}:
	default:
	}
	return r, true
}

func (d *demo) left() int {
	n := len(d.waiting)
	if d.running != nil {
		n++
	}
	return n
}

func (d *demo) tellQueue() {
	d.mu.Lock()
	n := d.left()
	d.mu.Unlock()
	d.sockets.tell("", "status", map[string]any{"status": map[string]any{"exec_info": map[string]any{"queue_remaining": n}}})
}

// work runs one prompt after the other, as ComfyUI does.
func (d *demo) work(ctx context.Context) {
	tidy := time.NewTicker(time.Minute)
	defer tidy.Stop()
	for {
		d.mu.Lock()
		var next *run
		if len(d.waiting) > 0 {
			next, d.waiting = d.waiting[0], d.waiting[1:]
			d.running = next
		}
		d.mu.Unlock()
		if next != nil {
			d.perform(ctx, next)
			d.tellQueue()
			continue
		}
		select {
		case <-ctx.Done():
			return
		case <-d.wake:
		case now := <-tidy.C:
			d.inputs.forget(now)
		}
	}
}

func (d *demo) perform(ctx context.Context, r *run) {
	r.begun = time.Now()
	outputs, ok := map[string]any{}, false
	defer func() {
		if fault := recover(); fault != nil {
			log.Printf("run: %v", fault)
			ok = false
		}
		d.settle(r, outputs, ok)
	}()
	d.sockets.tell(r.client, "execution_start", r.about(nil))
	d.sockets.tell(r.client, "execution_cached", r.about(map[string]any{"nodes": []string{}}))
	ok = d.steps(ctx, r, outputs)
}

func (r *run) about(more map[string]any) map[string]any {
	data := map[string]any{"prompt_id": r.id, "timestamp": time.Now().UnixMilli()}
	for key, value := range more {
		data[key] = value
	}
	return data
}

// steps goes through the nodes. It is false when somebody stopped the run.
func (d *demo) steps(ctx context.Context, r *run, outputs map[string]any) bool {
	states := map[string]any{}
	progress := func(id string, value, most int) {
		state := "running"
		if value == most {
			state = "finished"
		}
		states[id] = map[string]any{
			"value": value, "max": most, "state": state, "node_id": id, "display_node_id": id, "real_node_id": id,
			"parent_node_id": nil, "prompt_id": r.id,
		}
		nodes := make(map[string]any, len(states))
		for key, value := range states {
			nodes[key] = value
		}
		now := map[string]any{"prompt_id": r.id, "nodes": nodes}
		d.mu.Lock()
		r.now = now
		d.mu.Unlock()
		d.sockets.tell(r.client, "progress_state", now)
	}
	// What each output saves is known from the start; the previews are of the first picture.
	made := map[string][]result{}
	for _, id := range r.plan.outputs {
		made[id] = d.results(r.plan.graph.wish(id))
	}
	for _, id := range r.plan.order {
		n := r.plan.graph[id]
		d.sockets.tell(r.client, "executing", r.about(map[string]any{"node": id, "display_node": id}))
		if classes[n.Class].samples {
			if !d.sample(ctx, r, id, n, first(made, r.plan.outputs), progress) {
				return false
			}
			continue
		}
		progress(id, 0, 1)
		if !d.pause(ctx, r, nodeTime(n.Class)) {
			return false
		}
		if files, saves := made[id]; saves {
			output := d.keep(files, n)
			outputs[id] = output
			d.sockets.tell(r.client, "executed", r.about(map[string]any{"node": id, "display_node": id, "output": output}))
		}
		progress(id, 1, 1)
	}
	return true
}

func first(made map[string][]result, order []string) *result {
	for _, id := range order {
		if files := made[id]; len(files) > 0 {
			return &files[0]
		}
	}
	return nil
}

func nodeTime(class string) time.Duration {
	switch {
	case strings.Contains(class, "Loader"):
		return 380 * time.Millisecond
	case class == "ImageUpscaleWithModel":
		return 2200 * time.Millisecond
	case class == "VAEDecode", class == "CreateVideo":
		return 420 * time.Millisecond
	}
	return 160 * time.Millisecond
}

// sample counts the steps and shows the picture as it comes out of the noise.
func (d *demo) sample(ctx context.Context, r *run, id string, n *node, target *result, progress func(string, int, int)) bool {
	steps, _ := whole(n.Inputs["steps"])
	steps = max(1, steps)
	total := min(12*time.Second, max(3*time.Second, time.Duration(steps)*280*time.Millisecond))
	var shown *latent
	if target != nil {
		shown = d.latentOf(target)
	}
	// No more than 60 messages and 30 pictures, however many steps there are.
	stride := (steps + 59) / 60
	drawn := -1
	for step := min(stride, steps); ; step = min(step+stride, steps) {
		if !d.pause(ctx, r, total*time.Duration(stride)/time.Duration(steps)) {
			return false
		}
		d.sockets.tell(r.client, "progress", r.about(map[string]any{"value": step, "max": steps, "node": id}))
		progress(id, step, steps)
		if frame := step * 30 / steps; shown != nil && frame != drawn {
			drawn = frame
			d.sockets.show(r.client, shown.frame(float64(step)/float64(steps), step))
		}
		if step == steps {
			return true
		}
	}
}

// pause waits, or returns false at once when the run is stopped.
func (d *demo) pause(ctx context.Context, r *run, wait time.Duration) bool {
	timer := time.NewTimer(time.Duration(float64(wait) * d.tempo))
	defer timer.Stop()
	select {
	case <-timer.C:
		select {
		case <-r.stop:
			return false
		default:
			return true
		}
	case <-r.stop:
		return false
	case <-ctx.Done():
		return false
	}
}

func (d *demo) settle(r *run, outputs map[string]any, ok bool) {
	event, word := "execution_success", "success"
	if !ok {
		event, word = "execution_interrupted", "error"
	}
	done := r.about(nil)
	if !ok {
		done["node_id"], done["node_type"], done["executed"] = "", "", []string{}
	}
	begun := map[string]any{"prompt_id": r.id, "timestamp": r.begun.UnixMilli()}
	entry := &finished{number: r.number, outputs: outputs, status: map[string]any{
		"status_str": word, "completed": ok, "messages": [][]any{{"execution_start", begun}, {event, done}},
	}}
	// History first: whoever hears the event may ask for it at once.
	d.mu.Lock()
	d.history[r.id] = entry
	d.past = append(d.past, r.id)
	if len(d.past) > keptRuns {
		delete(d.history, d.past[0])
		d.past = d.past[1:]
	}
	d.running = nil
	d.mu.Unlock()
	d.sockets.tell(r.client, event, done)
	d.sockets.tell(r.client, "executing", r.about(map[string]any{"node": nil}))
}

// interrupt stops the running prompt, or only the one that is named.
func (d *demo) interrupt(id string) {
	d.mu.Lock()
	defer d.mu.Unlock()
	if r := d.running; r != nil && (id == "" || r.id == id) && !r.stopped {
		r.stopped = true
		close(r.stop)
	}
}

func (d *demo) drop(ids []string, all bool) {
	d.mu.Lock()
	d.waiting = slices.DeleteFunc(d.waiting, func(r *run) bool { return all || slices.Contains(ids, r.id) })
	d.mu.Unlock()
	d.tellQueue()
}

// MARK: Results

// results decides what comes out: the picture that fits the words, the clip that fits the picture, or the picture
// that was put in.
func (d *demo) results(w wish) []result {
	if w.moves {
		name := path.Base(strings.TrimSuffix(w.input, path.Ext(w.input)))
		if _, ok := clips[name]; !ok {
			name = "dunes"
			for _, p := range matching(w.prompt) {
				if _, ok := clips[p.Name]; ok {
					name = p.Name
					break
				}
			}
		}
		return []result{{clip: name}}
	}
	if !w.sampled {
		if w.input == "" {
			return nil
		}
		return []result{{input: w.input, grow: w.grow}}
	}
	if w.input != "" {
		return []result{{input: w.input, graded: true, grow: w.grow}}
	}
	choices := matching(w.prompt)
	width, height := w.width, w.height
	if width <= 0 || height <= 0 {
		width, height = choices[0].Width, choices[0].Height
	}
	width, height = scaled(width, height, w.grow)
	from := d.turn(w, len(choices))
	var out []result
	for i := range w.count {
		out = append(out, result{picture: choices[(from+i)%len(choices)], width: width, height: height})
	}
	return out
}

// turn picks one of several pictures. The same seed gives the same one, a new seed the next.
func (d *demo) turn(w wish, choices int) int {
	if choices < 2 {
		return 0
	}
	hash := fnv.New64a()
	_, _ = io.WriteString(hash, w.prompt)
	about := hash.Sum64()
	_, _ = io.WriteString(hash, "\x00"+w.seed)
	exact := hash.Sum64()
	d.mu.Lock()
	defer d.mu.Unlock()
	if place, ok := d.turns[exact]; ok {
		return place % choices
	}
	if len(d.turns) > 2000 {
		clear(d.turns)
	}
	place := 0
	if last, ok := d.turns[about]; ok {
		place = (last + 1) % choices
	}
	d.turns[about], d.turns[exact] = place, place
	return place
}

// keep gives the results their names and returns what the node reports.
func (d *demo) keep(files []result, n *node) map[string]any {
	prefix, _ := n.Inputs["filename_prefix"].(string)
	folder, kind := "", "output"
	if n.Class == "PreviewImage" {
		prefix, kind = "ComfyUI_temp", "temp"
	}
	prefix = strings.ReplaceAll(prefix, "\\", "/")
	if at := strings.LastIndex(prefix, "/"); at >= 0 {
		folder, prefix = plainName(prefix[:at]), prefix[at+1:]
	}
	if prefix = plainName(prefix); prefix == "" {
		prefix = "ComfyUI"
	}
	list := []map[string]any{}
	d.mu.Lock()
	defer d.mu.Unlock()
	for _, file := range files {
		d.files++
		ext := ".jpg"
		switch {
		case file.clip != "":
			ext = ".mp4"
		case file.input != "" && !file.graded && file.grow == 1:
			ext = path.Ext(file.input)
		}
		name := fmt.Sprintf("%s_%05d_%s", prefix, d.files, ext)
		d.made[folder+"/"+name] = file
		d.order = append(d.order, folder+"/"+name)
		if len(d.order) > keptResults {
			delete(d.made, d.order[0])
			d.order = d.order[1:]
		}
		list = append(list, map[string]any{"filename": name, "subfolder": folder, "type": kind})
	}
	output := map[string]any{"images": list}
	if len(files) > 0 && files[0].clip != "" {
		output["animated"] = []bool{true}
	}
	return output
}

// plainName keeps letters, digits and a few signs, so a name can stand in a path.
func plainName(name string) string {
	clean := strings.Map(func(r rune) rune {
		if r == '-' || r == '_' || r == ' ' || r >= '0' && r <= '9' || r >= 'A' && r <= 'Z' || r >= 'a' && r <= 'z' {
			return r
		}
		return -1
	}, name)
	return strings.TrimSpace(clean[:min(len(clean), 60)])
}

func (d *demo) latentOf(target *result) *latent {
	easel <- struct{}{}
	defer func() { <-easel }()
	name, w, h := "", target.width, target.height
	switch {
	case target.picture != nil:
		name = target.picture.Name
	case target.clip != "":
		name, w, h = target.clip, clips[target.clip].width, clips[target.clip].height
	default:
		file := d.inputs.named(target.input)
		if file == nil {
			return nil
		}
		source, err := decoded(file.open())
		if err != nil {
			return nil
		}
		return newLatent(source, source.Bounds().Dx(), source.Bounds().Dy())
	}
	source, err := decoded(stored("small/" + name + ".jpg"))
	if err != nil {
		return nil
	}
	return newLatent(source, w, h)
}

// draw returns the file of a result, and its type.
func (d *demo) draw(file result) (io.ReadSeeker, string) {
	if file.clip != "" {
		return stored("video/" + file.clip + ".mp4"), "video/mp4"
	}
	if file.picture != nil {
		p := file.picture
		if p.Width == file.width && p.Height == file.height {
			return stored("full/" + p.Name + ".jpg"), "image/jpeg"
		}
		easel <- struct{}{}
		defer func() { <-easel }()
		source, err := decoded(stored("full/" + p.Name + ".jpg"))
		if err != nil {
			return nil, ""
		}
		return bytes.NewReader(jpegOf(filled(source, file.width, file.height), 88)), "image/jpeg"
	}
	input := d.inputs.named(file.input)
	if input == nil {
		return nil, ""
	}
	if file.grow > 1 && !file.graded && input.larger != "" {
		return stored(input.larger), "image/jpeg"
	}
	if file.graded || file.grow != 1 {
		easel <- struct{}{}
		defer func() { <-easel }()
		// What can’t be opened here comes back as it is.
		if source, err := decoded(input.open()); err == nil {
			w, h := scaled(source.Bounds().Dx(), source.Bounds().Dy(), file.grow)
			drawn := filled(source, w, h)
			if file.graded {
				drawn = graded(drawn)
			}
			return bytes.NewReader(jpegOf(drawn, 88)), "image/jpeg"
		}
	}
	return input.open(), input.mime
}

// share is how much of a run is done, from 0 to 1. The memory of the pretended card goes by it.
func (d *demo) share() float64 {
	d.mu.Lock()
	defer d.mu.Unlock()
	if d.running == nil {
		return 0
	}
	return math.Min(1, time.Since(d.running.begun).Seconds()/2)
}
