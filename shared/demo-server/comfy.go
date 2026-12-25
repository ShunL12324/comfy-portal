package main

import (
	"encoding/json"
	"errors"
	"net/http"
	"path"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"
)

// demo is the whole server: ComfyUI's addresses, and the assistant's.
type demo struct {
	mux     *http.ServeMux
	sockets sockets
	inputs  *inputs
	chats   chan struct{}
	tempo   float64 // 1 is the usual pace
	wake    chan struct{}

	mu      sync.Mutex
	count   int
	waiting []*run
	running *run
	history map[string]*finished
	past    []string // ids in history, the oldest first
	files   int
	made    map[string]result // "folder/name"
	order   []string          // keys of made, the oldest first
	turns   map[uint64]int
}

// samples are the workflows on this server. The first one was edited last, so the app puts it on top.
var samples = []string{"Studio Portrait", "Night Street", "Red Cabin", "Image to Video", "Upscale 4x"}

var samplesSaved = time.Date(2026, 12, 20, 9, 0, 0, 0, time.UTC)

func newDemo(tempo float64) *demo {
	d := &demo{
		mux: http.NewServeMux(), inputs: newInputs(), chats: make(chan struct{}, 12), tempo: tempo, wake: make(chan struct{}, 1),
		sockets: sockets{open: map[*socket]struct{}{}}, history: map[string]*finished{}, made: map[string]result{}, turns: map[uint64]int{},
	}
	for pattern, handler := range map[string]http.HandlerFunc{
		"GET /{$}":                        d.root,
		"GET /ws":                         d.socket,
		"GET /system_stats":               d.stats,
		"GET /features":                   d.features,
		"GET /object_info":                d.nodes,
		"GET /object_info/{class}":        d.nodes,
		"GET /prompt":                     d.remaining,
		"POST /prompt":                    d.prompt,
		"GET /queue":                      d.queue,
		"POST /queue":                     d.changeQueue,
		"POST /interrupt":                 d.stopRun,
		"POST /free":                      d.nothing,
		"GET /history":                    d.allHistory,
		"GET /history/{id}":               d.oneHistory,
		"POST /history":                   d.nothing,
		"GET /view":                       d.view,
		"POST /upload/image":              d.upload,
		"POST /upload/mask":               d.upload,
		"GET /assets":                     d.assets,
		"POST /assets":                    d.addAsset,
		"GET /assets/{id}":                d.asset,
		"PUT /assets/{id}":                d.renameAsset,
		"DELETE /assets/{id}":             d.deleteAsset,
		"GET /assets/{id}/content":        d.assetContent,
		"GET /vhs/queryvideo":             d.videoInfo,
		"GET /models":                     d.folders,
		"GET /models/{folder}":            d.modelNames,
		"GET /experiment/models":          d.folderList,
		"GET /experiment/models/{folder}": d.modelList,
		"GET /experiment/models/preview/{rest...}": d.modelPicture,
		"GET /embeddings":                          d.empty,
		"GET /extensions":                          d.empty,
		"GET /userdata":                            d.savedFiles,
		"GET /userdata/{file...}":                  d.savedFile,
		"GET /cpe/workflow/list":                   d.workflows,
		"GET /cpe/workflow/get-and-convert":        d.workflow,
		"GET /internal/logs":                       d.logText,
		"GET /internal/logs/raw":                   d.logLines,
		"GET /v1/models":                           d.chatModels,
		"POST /v1/chat/completions":                d.completions,
		"POST /v1/responses":                       d.responses,
		"/v1/":                                     d.otherFormats,
	} {
		d.mux.HandleFunc(pattern, handler)
	}
	d.mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		refuse(w, http.StatusNotFound, "The demo server does not have this address.")
	})
	return d
}

func (d *demo) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// ComfyUI answers with and without /api.
	if strings.HasPrefix(r.URL.Path, "/api/") {
		http.StripPrefix("/api", d.mux).ServeHTTP(w, r)
		return
	}
	d.mux.ServeHTTP(w, r)
}

func (d *demo) root(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]any{"name": "Comfy Portal demo server", "note": "All results were made before. No model runs here."})
}

func (d *demo) nothing(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]any{})
}
func (d *demo) empty(w http.ResponseWriter, _ *http.Request) { reply(w, http.StatusOK, []string{}) }

const gib = 1 << 30

func (d *demo) stats(w http.ResponseWriter, _ *http.Request) {
	video, memory := 24*gib, 64*gib
	busy := d.share()
	free := video - int((3.4+13.8*busy)*gib)
	reply(w, http.StatusOK, map[string]any{
		"system": map[string]any{
			"os": "posix", "comfyui_version": "0.50.0-demo", "python_version": "demo", "pytorch_version": "demo", "embedded_python": false,
			"argv": []string{"demo-server"}, "ram_total": memory, "ram_free": memory - int((11+6*busy)*gib),
		},
		"devices": []map[string]any{{
			"name": "cuda:0 Demo GPU", "type": "cuda", "index": 0, "vram_total": video, "vram_free": free,
			"torch_vram_total": video, "torch_vram_free": free,
		}},
	})
}

func (d *demo) features(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]any{"supports_preview_metadata": false, "max_upload_size": uploadLimit, "assets": true})
}

func (d *demo) nodes(w http.ResponseWriter, r *http.Request) {
	files, about := d.inputs.pictures(), map[string]any{}
	only := r.PathValue("class")
	for name := range classes {
		if only == "" || only == name {
			about[name] = objectInfo(name, files)
		}
	}
	reply(w, http.StatusOK, about)
}

func (d *demo) socket(w http.ResponseWriter, r *http.Request) {
	client := r.URL.Query().Get("clientId")
	if client == "" || len(client) > 128 {
		client = newID()
	}
	d.sockets.serve(w, r, client, func(s *socket) {
		d.mu.Lock()
		left := d.left()
		var now map[string]any
		if d.running != nil && d.running.client == client {
			now = d.running.now
		}
		d.mu.Unlock()
		say := func(event string, data map[string]any) {
			raw, _ := json.Marshal(map[string]any{"type": event, "data": data})
			s.push(message{textFrame, raw})
		}
		say("status", map[string]any{"status": map[string]any{"exec_info": map[string]any{"queue_remaining": left}}, "sid": client})
		if now != nil {
			say("progress_state", now)
		}
	})
}

// MARK: Prompts and the queue

func (d *demo) remaining(w http.ResponseWriter, _ *http.Request) {
	d.mu.Lock()
	n := d.left()
	d.mu.Unlock()
	reply(w, http.StatusOK, map[string]any{"exec_info": map[string]any{"queue_remaining": n}})
}

func read(w http.ResponseWriter, r *http.Request, into any) bool {
	decoder := json.NewDecoder(r.Body)
	decoder.UseNumber()
	err := decoder.Decode(into)
	if err == nil {
		return true
	}
	var over *http.MaxBytesError
	if errors.As(err, &over) {
		refuse(w, http.StatusRequestEntityTooLarge, "This is too large for the demo server.")
	} else {
		refuse(w, http.StatusBadRequest, "This is not the JSON that belongs here.")
	}
	return false
}

func (d *demo) prompt(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Prompt graph  `json:"prompt"`
		Client string `json:"client_id"`
		ID     string `json:"prompt_id"`
	}
	if !read(w, r, &body) {
		return
	}
	if len(body.Prompt) == 0 || len(body.Prompt) > 500 {
		reply(w, http.StatusBadRequest, refused("no_prompt", "No prompt provided", nil))
		return
	}
	plan, wrong := check(body.Prompt, d.inputs.pictures())
	if wrong != nil {
		reply(w, http.StatusBadRequest, wrong)
		return
	}
	if len(body.ID) != 36 || d.knows(body.ID) {
		body.ID = newID()
	}
	run, ok := d.enqueue(body.ID, body.Client, plan)
	if !ok {
		reply(w, http.StatusBadRequest, refused("queue_full", "The queue of the demo server is full. Try again in a minute.", nil))
		return
	}
	reply(w, http.StatusOK, map[string]any{"prompt_id": run.id, "number": run.number, "node_errors": map[string]any{}})
}

func (d *demo) knows(id string) bool {
	d.mu.Lock()
	defer d.mu.Unlock()
	return d.history[id] != nil || d.running != nil && d.running.id == id ||
		slices.ContainsFunc(d.waiting, func(r *run) bool { return r.id == id })
}

// row is a prompt as the queue lists it. What is in it stays out: everybody with the token can read the queue.
func row(number int, id string) []any {
	return []any{number, id, map[string]any{}, map[string]any{}, []string{}}
}

func (d *demo) queue(w http.ResponseWriter, _ *http.Request) {
	running, waiting := [][]any{}, [][]any{}
	d.mu.Lock()
	if d.running != nil {
		running = append(running, row(d.running.number, d.running.id))
	}
	for _, r := range d.waiting {
		waiting = append(waiting, row(r.number, r.id))
	}
	d.mu.Unlock()
	reply(w, http.StatusOK, map[string]any{"queue_running": running, "queue_pending": waiting})
}

func (d *demo) changeQueue(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Delete []string `json:"delete"`
		Clear  bool     `json:"clear"`
	}
	if !read(w, r, &body) {
		return
	}
	d.drop(body.Delete, body.Clear)
	d.nothing(w, r)
}

func (d *demo) stopRun(w http.ResponseWriter, r *http.Request) {
	var body struct {
		ID string `json:"prompt_id"`
	}
	if r.ContentLength != 0 && !read(w, r, &body) {
		return
	}
	d.interrupt(body.ID)
	d.nothing(w, r)
}

func (f *finished) entry(id string) map[string]any {
	return map[string]any{"prompt": row(f.number, id), "outputs": f.outputs, "status": f.status, "meta": map[string]any{}}
}

func (d *demo) allHistory(w http.ResponseWriter, r *http.Request) {
	most := 50
	if n, err := strconv.Atoi(r.URL.Query().Get("max_items")); err == nil && n > 0 {
		most = min(n, keptRuns)
	}
	entries := map[string]any{}
	d.mu.Lock()
	for _, id := range d.past[max(0, len(d.past)-most):] {
		entries[id] = d.history[id].entry(id)
	}
	d.mu.Unlock()
	reply(w, http.StatusOK, entries)
}

func (d *demo) oneHistory(w http.ResponseWriter, r *http.Request) {
	id, entries := r.PathValue("id"), map[string]any{}
	d.mu.Lock()
	if f := d.history[id]; f != nil {
		entries[id] = f.entry(id)
	}
	d.mu.Unlock()
	reply(w, http.StatusOK, entries)
}

// MARK: Files

func (d *demo) view(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	name, folder := q.Get("filename"), strings.Trim(q.Get("subfolder"), "/")
	if q.Get("type") == "input" {
		d.send(w, r, d.inputs.named(path.Join(folder, name)), q.Get("preview") != "")
		return
	}
	d.mu.Lock()
	file, ok := d.made[folder+"/"+name]
	d.mu.Unlock()
	if !ok {
		refuse(w, http.StatusNotFound, "The demo server does not have this file.")
		return
	}
	data, kind := d.draw(file)
	if data == nil {
		refuse(w, http.StatusNotFound, "The demo server does not have this file any more.")
		return
	}
	w.Header().Set("Content-Type", kind)
	http.ServeContent(w, r, "", time.Time{}, data)
}

func (d *demo) send(w http.ResponseWriter, r *http.Request, file *inputFile, preview bool) {
	if file == nil {
		refuse(w, http.StatusNotFound, "The demo server does not have this file.")
		return
	}
	w.Header().Set("Cache-Control", "private, max-age=600")
	if preview && file.small != "" {
		w.Header().Set("Content-Type", mimeOf(path.Ext(file.small)))
		http.ServeContent(w, r, "", time.Time{}, stored(file.small))
		return
	}
	w.Header().Set("Content-Type", file.mime)
	http.ServeContent(w, r, "", time.Time{}, file.open())
}

func (d *demo) receive(w http.ResponseWriter, r *http.Request) *inputFile {
	file, err := d.inputs.receive(r)
	switch {
	case err == nil:
		return file
	case errors.Is(err, errTooLarge):
		refuse(w, http.StatusRequestEntityTooLarge, err.Error())
	default:
		refuse(w, http.StatusBadRequest, err.Error())
	}
	return nil
}

func (d *demo) upload(w http.ResponseWriter, r *http.Request) {
	if file := d.receive(w, r); file != nil {
		reply(w, http.StatusOK, map[string]any{"name": file.path, "subfolder": "", "type": "input"})
	}
}

func (d *demo) addAsset(w http.ResponseWriter, r *http.Request) {
	if file := d.receive(w, r); file != nil {
		reply(w, http.StatusCreated, file.asset())
	}
}

func (d *demo) assets(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	wanted := strings.ToLower(q.Get("name_contains"))
	list := []map[string]any{}
	for _, file := range d.inputs.list() {
		if !strings.HasPrefix(file.mime, "audio/") && strings.Contains(strings.ToLower(file.name), wanted) {
			list = append(list, file.asset())
		}
	}
	total := len(list)
	if most, err := strconv.Atoi(q.Get("limit")); err == nil && most > 0 && most < total {
		list = list[:most]
	}
	reply(w, http.StatusOK, map[string]any{"assets": list, "total": total, "has_more": len(list) < total})
}

func (d *demo) assetOf(r *http.Request) *inputFile {
	id := r.PathValue("id")
	return d.inputs.find(func(f *inputFile) bool { return f.id == id })
}

func (d *demo) asset(w http.ResponseWriter, r *http.Request) {
	if file := d.assetOf(r); file != nil {
		reply(w, http.StatusOK, file.asset())
		return
	}
	refuse(w, http.StatusNotFound, "The demo server does not have this file.")
}

func (d *demo) assetContent(w http.ResponseWriter, r *http.Request) {
	d.send(w, r, d.assetOf(r), r.URL.Query().Get("preview") != "")
}

func (d *demo) renameAsset(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Name string `json:"name"`
	}
	if !read(w, r, &body) {
		return
	}
	name := strings.TrimSpace(body.Name)
	if name == "" || len(name) > 200 {
		refuse(w, http.StatusBadRequest, "This name can’t be used.")
		return
	}
	if file := d.inputs.rename(r.PathValue("id"), name); file != nil {
		reply(w, http.StatusOK, file.asset())
		return
	}
	refuse(w, http.StatusConflict, "The files of the demo server stay as they are.")
}

func (d *demo) deleteAsset(w http.ResponseWriter, r *http.Request) {
	if file := d.assetOf(r); file != nil && file.stored != "" {
		refuse(w, http.StatusConflict, "The files of the demo server stay as they are.")
		return
	}
	d.inputs.remove(r.PathValue("id"))
	w.WriteHeader(http.StatusNoContent)
}

func (d *demo) videoInfo(w http.ResponseWriter, r *http.Request) {
	file := d.inputs.named(r.URL.Query().Get("filename"))
	if file == nil || file.stored == "" || !strings.HasPrefix(file.mime, "video/") {
		refuse(w, http.StatusNotFound, "The demo server knows nothing about this video.")
		return
	}
	about := map[string]any{"size": []int{file.width, file.height}, "fps": clipRate, "frames": int(clipSeconds * clipRate), "duration": clipSeconds}
	reply(w, http.StatusOK, map[string]any{"source": about, "loaded": about})
}

// MARK: Models

func modelsIn(folder string) ([]string, bool) {
	if name, ok := folderAlias[folder]; ok {
		folder = name
	}
	names, ok := models[folder]
	return names, ok
}

func (d *demo) folders(w http.ResponseWriter, _ *http.Request) { reply(w, http.StatusOK, modelFolders) }

func (d *demo) modelNames(w http.ResponseWriter, r *http.Request) {
	names, ok := modelsIn(r.PathValue("folder"))
	if !ok {
		refuse(w, http.StatusNotFound, "The demo server does not have this folder.")
		return
	}
	reply(w, http.StatusOK, names)
}

func (d *demo) folderList(w http.ResponseWriter, _ *http.Request) {
	list := []map[string]any{}
	for _, name := range modelFolders {
		list = append(list, map[string]any{"name": name, "folders": []string{"/models/" + name}})
	}
	reply(w, http.StatusOK, list)
}

func (d *demo) modelList(w http.ResponseWriter, r *http.Request) {
	names, ok := modelsIn(r.PathValue("folder"))
	if !ok {
		refuse(w, http.StatusNotFound, "The demo server does not have this folder.")
		return
	}
	list := []map[string]any{}
	for _, name := range names {
		list = append(list, map[string]any{"name": name, "pathIndex": 0, "size": 6_938_040_682, "modified": samplesSaved.Unix()})
	}
	reply(w, http.StatusOK, list)
}

// modelPicture answers /experiment/models/preview/{folder}/{index}/{name}.
func (d *demo) modelPicture(w http.ResponseWriter, r *http.Request) {
	name, ok := modelPictures[path.Base(r.PathValue("rest"))]
	if !ok {
		refuse(w, http.StatusNotFound, "This model has no picture.")
		return
	}
	w.Header().Set("Content-Type", "image/jpeg")
	http.ServeContent(w, r, "", time.Time{}, stored("small/"+name+".jpg"))
}

// MARK: Workflows

func sampleFile(name string) []byte {
	raw, err := content.ReadFile("content/workflows/" + name + ".json")
	if err != nil {
		return nil
	}
	return raw
}

func sampleAt(place int) float64 {
	return float64(samplesSaved.Add(-time.Duration(place) * time.Hour).Unix())
}

// workflows answers for the Comfy Portal extension, which the app syncs with.
func (d *demo) workflows(w http.ResponseWriter, _ *http.Request) {
	list := []map[string]any{}
	for i, name := range samples {
		list = append(list, map[string]any{"filename": name + ".json", "size": len(sampleFile(name)), "modified": sampleAt(i)})
	}
	reply(w, http.StatusOK, map[string]any{"status": "success", "workflows": list})
}

func (d *demo) workflow(w http.ResponseWriter, r *http.Request) {
	name := strings.TrimSuffix(r.URL.Query().Get("filename"), ".json")
	if !slices.Contains(samples, name) {
		reply(w, http.StatusNotFound, map[string]any{"status": "error", "message": "The demo server does not have this workflow."})
		return
	}
	reply(w, http.StatusOK, map[string]any{"status": "success", "data": map[string]any{
		"filename": name + ".json", "workflow": json.RawMessage(sampleFile(name)),
	}})
}

// savedFiles lists the same workflows where ComfyUI itself keeps them.
func (d *demo) savedFiles(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	if strings.Trim(q.Get("dir"), "/") != "workflows" {
		d.empty(w, r)
		return
	}
	list := []any{}
	for i, name := range samples {
		if q.Get("full_info") == "true" {
			list = append(list, map[string]any{"path": name + ".json", "size": len(sampleFile(name)), "modified": sampleAt(i), "created": sampleAt(i)})
		} else {
			list = append(list, name+".json")
		}
	}
	reply(w, http.StatusOK, list)
}

func (d *demo) savedFile(w http.ResponseWriter, r *http.Request) {
	folder, file := path.Split(r.PathValue("file"))
	name := strings.TrimSuffix(file, ".json")
	if folder != "workflows/" || !slices.Contains(samples, name) {
		refuse(w, http.StatusNotFound, "The demo server does not have this file.")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	_, _ = w.Write(sampleFile(name))
}

// MARK: Log

var logbook = []string{
	"Comfy Portal demo server",
	"This server shows prepared results. No model runs here, and nothing is written to disk.",
	"Device: cuda:0 Demo GPU : 24576 MB (not a real card)",
	"To see the GUI go to: the Comfy Portal app",
}

func (d *demo) logText(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, strings.Join(logbook, "\n"))
}

func (d *demo) logLines(w http.ResponseWriter, _ *http.Request) {
	entries := []map[string]any{}
	for _, line := range logbook {
		entries = append(entries, map[string]any{"t": samplesSaved.Format(time.RFC3339), "m": line + "\n"})
	}
	reply(w, http.StatusOK, map[string]any{"entries": entries, "size": map[string]any{"cols": 120, "rows": 40}})
}
