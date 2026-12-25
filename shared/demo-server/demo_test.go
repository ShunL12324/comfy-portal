package main

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"image"
	"io"
	"mime/multipart"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

const testToken = "abcd-efgh-2345-6789"

// bench is a server that does everything a hundred times as fast.
type bench struct {
	t      *testing.T
	demo   *demo
	server *httptest.Server
}

func newBench(t *testing.T) *bench {
	d := newDemo(0.01)
	ctx, cancel := context.WithCancel(context.Background())
	go d.work(ctx)
	server := httptest.NewServer(newGuard(testToken, d))
	t.Cleanup(func() { cancel(); d.sockets.closeAll(); server.Close() })
	return &bench{t, d, server}
}

func (b *bench) send(method, path, token, kind string, body io.Reader) (int, http.Header, []byte) {
	b.t.Helper()
	r, err := http.NewRequest(method, b.server.URL+path, body)
	if err != nil {
		b.t.Fatal(err)
	}
	if token != "" {
		r.Header.Set("Authorization", "Bearer "+token)
	}
	if kind != "" {
		r.Header.Set("Content-Type", kind)
	}
	answer, err := http.DefaultClient.Do(r)
	if err != nil {
		b.t.Fatal(err)
	}
	defer answer.Body.Close()
	data, err := io.ReadAll(answer.Body)
	if err != nil {
		b.t.Fatal(err)
	}
	return answer.StatusCode, answer.Header, data
}

// ask sends a request with the token and reads the JSON that comes back.
func (b *bench) ask(want int, method, path string, body any) map[string]any {
	b.t.Helper()
	var from io.Reader
	if body != nil {
		raw, _ := json.Marshal(body)
		from = bytes.NewReader(raw)
	}
	status, _, data := b.send(method, path, testToken, "application/json", from)
	if status != want {
		b.t.Fatalf("%s %s: %d, want %d: %s", method, path, status, want, data)
	}
	var object map[string]any
	if len(data) > 0 && data[0] == '{' {
		if err := json.Unmarshal(data, &object); err != nil {
			b.t.Fatal(err)
		}
	}
	return object
}

type heard struct {
	event string
	data  map[string]any
	image []byte
}

// listen opens a socket as the app does.
func (b *bench) listen(client string) <-chan heard {
	b.t.Helper()
	address, _ := url.Parse(b.server.URL)
	conn, err := net.Dial("tcp", address.Host)
	if err != nil {
		b.t.Fatal(err)
	}
	b.t.Cleanup(func() { conn.Close() })
	fmt.Fprintf(conn, "GET /ws?clientId=%s HTTP/1.1\r\nHost: demo\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"+
		"Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nAuthorization: Bearer %s\r\n\r\n", client, testToken)
	from := bufio.NewReader(conn)
	answer, err := http.ReadResponse(from, nil)
	if err != nil || answer.StatusCode != http.StatusSwitchingProtocols {
		b.t.Fatalf("no socket: %v %v", answer, err)
	}
	if got := answer.Header.Get("Sec-WebSocket-Accept"); got != "s3pPLMBiTxaQ9kYGzzhZRbK+xOo=" { // the example of RFC 6455
		b.t.Fatalf("wrong key: %s", got)
	}
	out := make(chan heard, 4096)
	go func() {
		defer close(out)
		for {
			var head [2]byte
			if _, err := io.ReadFull(from, head[:]); err != nil {
				return
			}
			size := int(head[1])
			switch size {
			case 126:
				var n uint16
				_ = binary.Read(from, binary.BigEndian, &n)
				size = int(n)
			case 127:
				var n uint64
				_ = binary.Read(from, binary.BigEndian, &n)
				size = int(n)
			}
			data := make([]byte, size)
			if _, err := io.ReadFull(from, data); err != nil {
				return
			}
			if head[0]&0x0F == binaryFrame {
				out <- heard{event: "preview", image: data[8:]}
				continue
			}
			var m struct {
				Type string         `json:"type"`
				Data map[string]any `json:"data"`
			}
			_ = json.Unmarshal(data, &m)
			out <- heard{event: m.Type, data: m.Data}
		}
	}()
	return out
}

func (b *bench) next(from <-chan heard) heard {
	b.t.Helper()
	select {
	case h, ok := <-from:
		if !ok {
			b.t.Fatal("the socket closed")
		}
		return h
	case <-time.After(20 * time.Second):
		b.t.Fatal("nothing came")
	}
	return heard{}
}

func (b *bench) workflow(name string) map[string]any {
	b.t.Helper()
	got := b.ask(200, "GET", "/api/cpe/workflow/get-and-convert?filename="+url.QueryEscape(name+".json"), nil)
	return got["data"].(map[string]any)["workflow"].(map[string]any)
}

// run sends a workflow and waits until it is done. It returns the files.
func (b *bench) run(workflow any) (files []map[string]any, previews [][]byte) {
	b.t.Helper()
	client := newID()
	from := b.listen(client)
	if h := b.next(from); h.event != "status" || h.data["sid"] != client {
		b.t.Fatalf("no greeting: %v", h)
	}
	id := newID()
	got := b.ask(200, "POST", "/prompt", map[string]any{"prompt": workflow, "client_id": client, "prompt_id": id})
	if got["prompt_id"] != id {
		b.t.Fatalf("another id: %v", got)
	}
	for {
		h := b.next(from)
		if h.event == "preview" {
			previews = append(previews, h.image)
		}
		if h.event == "execution_success" {
			break
		}
		if h.event == "execution_interrupted" {
			b.t.Fatal("interrupted")
		}
	}
	entry := b.ask(200, "GET", "/history/"+id, nil)[id].(map[string]any)
	if entry["status"].(map[string]any)["status_str"] != "success" {
		b.t.Fatalf("history: %v", entry)
	}
	for _, output := range entry["outputs"].(map[string]any) {
		for _, file := range output.(map[string]any)["images"].([]any) {
			files = append(files, file.(map[string]any))
		}
	}
	return files, previews
}

func (b *bench) file(about map[string]any) (kind string, data []byte) {
	b.t.Helper()
	q := url.Values{"filename": {about["name"].(string)}, "subfolder": {about["subfolder"].(string)}, "type": {about["type"].(string)}}
	status, head, data := b.send("GET", "/view?"+q.Encode(), testToken, "", nil)
	if status != 200 {
		b.t.Fatalf("no file for %v: %d", about, status)
	}
	return head.Get("Content-Type"), data
}

func (b *bench) made(about map[string]any) (string, []byte) {
	about["name"] = about["filename"]
	return b.file(about)
}

func sizeOf(t *testing.T, data []byte) (int, int) {
	t.Helper()
	c, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil {
		t.Fatal(err)
	}
	return c.Width, c.Height
}

func set(workflow map[string]any, node, key string, value any) {
	workflow[node].(map[string]any)["inputs"].(map[string]any)[key] = value
}

// MARK: The token

func TestNothingWithoutTheToken(t *testing.T) {
	b := newBench(t)
	for _, path := range []string{"/", "/system_stats", "/object_info", "/ws", "/view?filename=dunes.jpg&type=input", "/v1/models", "/api/assets", "/nothing"} {
		status, head, data := b.send("GET", path, "", "", nil)
		if status != 401 || head.Get("WWW-Authenticate") == "" {
			t.Errorf("%s without a token: %d %s", path, status, data)
		}
	}
	// The app looks for a server without one, however often others tried.
	for range 200 {
		if status, _, _ := b.send("GET", "/system_stats", "", "", nil); status != 401 {
			t.Fatalf("without a token: %d", status)
		}
	}
	seen := map[int]int{}
	for i := range 100 {
		status, _, _ := b.send("GET", "/system_stats", fmt.Sprintf("wrong-token-%d", i), "", nil)
		seen[status]++
	}
	if seen[401] < 60 || seen[429] == 0 || seen[200] != 0 {
		t.Fatalf("wrong tokens: %v", seen)
	}
	for _, token := range []string{testToken, "ABCD-EFGH-2345-6789", "abcdefgh23456789", "abcd\u2013efgh 2345 6789"} {
		if status, _, _ := b.send("GET", "/system_stats", token, "", nil); status != 200 {
			t.Errorf("%s: %d", token, status)
		}
	}
}

func TestRequestsAreLimited(t *testing.T) {
	b := newBench(t)
	large := `{"prompt":{"1":{"class_type":"` + strings.Repeat("x", bodyLimit) + `"}}}`
	if status, _, _ := b.send("POST", "/prompt", testToken, "application/json", strings.NewReader(large)); status != 413 {
		t.Errorf("a prompt of a megabyte: %d", status)
	}
	calls := newBucket(100, 600)
	now, passed := time.Now(), 0
	for range 1000 {
		if calls.take(now) {
			passed++
		}
	}
	if passed != 600 || !calls.take(now.Add(time.Second)) {
		t.Errorf("%d of 1000 passed at once", passed)
	}
	if len(b.demo.sockets.open) != 0 {
		t.Error("a socket is open")
	}
}

// MARK: Runs

func TestEverySampleRuns(t *testing.T) {
	b := newBench(t)
	want := map[string][2]int{
		"Studio Portrait": {896, 1152}, "Night Street": {832, 1248}, "Red Cabin": {896, 1152}, "Upscale 4x": {1024, 1024}, "Image to Video": {},
	}
	listed := b.ask(200, "GET", "/api/cpe/workflow/list", nil)["workflows"].([]any)
	if len(listed) != len(want) || listed[0].(map[string]any)["filename"] != "Studio Portrait.json" {
		t.Fatalf("workflows: %v", listed)
	}
	for name, size := range want {
		files, previews := b.run(b.workflow(name))
		if len(files) != 1 {
			t.Fatalf("%s: %v", name, files)
		}
		kind, data := b.made(files[0])
		if size[0] == 0 {
			if kind != "video/mp4" || !bytes.Contains(data[:16], []byte("ftyp")) {
				t.Errorf("%s is %s", name, kind)
			}
		} else if w, h := sizeOf(t, data); kind != "image/jpeg" || w != size[0] || h != size[1] {
			t.Errorf("%s is %s, %d × %d", name, kind, w, h)
		}
		if name != "Upscale 4x" && len(previews) < 8 {
			t.Errorf("%s showed %d previews", name, len(previews))
		}
		for _, preview := range previews {
			if w, h := sizeOf(t, preview); max(w, h) > previewSide || len(preview) > 200<<10 {
				t.Errorf("%s: a preview of %d × %d, %d bytes", name, w, h, len(preview))
			}
		}
	}
}

// The three templates of the app.
var templates = map[string]string{
	"text": `{
"1":{"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"sd_xl_base_1.0.safetensors"}},
"2":{"class_type":"CLIPTextEncode","inputs":{"text":"cinematic studio portrait, soft rim light, crisp detail","clip":["1",1]}},
"3":{"class_type":"CLIPTextEncode","inputs":{"text":"blurry, watermark, low quality","clip":["1",1]}},
"4":{"class_type":"EmptyLatentImage","inputs":{"width":1024,"height":1024,"batch_size":1}},
"5":{"class_type":"KSampler","inputs":{"seed":48291042,"steps":24,"cfg":6.5,"sampler_name":"dpmpp_2m","scheduler":"karras","denoise":1.0,"model":["1",0],"positive":["2",0],"negative":["3",0],"latent_image":["4",0]}},
"6":{"class_type":"VAEDecode","inputs":{"samples":["5",0],"vae":["1",2]}},
"7":{"class_type":"SaveImage","inputs":{"filename_prefix":"ComfyPortal","images":["6",0]}}}`,
	"image": `{
"1":{"class_type":"CheckpointLoaderSimple","inputs":{"ckpt_name":"sd_xl_base_1.0.safetensors"}},
"2":{"class_type":"LoadImage","inputs":{"image":"example.png","upload":"image"}},
"3":{"class_type":"VAEEncode","inputs":{"pixels":["2",0],"vae":["1",2]}},
"4":{"class_type":"CLIPTextEncode","inputs":{"text":"refined lighting, film grain, natural texture","clip":["1",1]}},
"5":{"class_type":"CLIPTextEncode","inputs":{"text":"blurry, distorted, low quality","clip":["1",1]}},
"6":{"class_type":"KSampler","inputs":{"seed":19402811,"steps":20,"cfg":6.0,"sampler_name":"euler","scheduler":"normal","denoise":0.65,"model":["1",0],"positive":["4",0],"negative":["5",0],"latent_image":["3",0]}},
"7":{"class_type":"VAEDecode","inputs":{"samples":["6",0],"vae":["1",2]}},
"8":{"class_type":"SaveImage","inputs":{"filename_prefix":"ComfyPortal_Img2Img","images":["7",0]}}}`,
	"upscale": `{
"1":{"class_type":"LoadImage","inputs":{"image":"example.png","upload":"image"}},
"2":{"class_type":"UpscaleModelLoader","inputs":{"model_name":"4x-UltraSharp.pth"}},
"3":{"class_type":"ImageUpscaleWithModel","inputs":{"upscale_model":["2",0],"image":["1",0]}},
"4":{"class_type":"SaveImage","inputs":{"filename_prefix":"ComfyPortal_Upscale","images":["3",0]}}}`,
}

func TestTheAppsTemplatesRun(t *testing.T) {
	b := newBench(t)
	for name, size := range map[string]int{"text": 1024, "image": 384, "upscale": 1536} {
		files, _ := b.run(json.RawMessage(templates[name]))
		_, data := b.made(files[0])
		if w, h := sizeOf(t, data); w != size || h != size {
			t.Errorf("%s is %d × %d", name, w, h)
		}
	}
}

func TestSeedsAndPromptsChooseThePicture(t *testing.T) {
	b := newBench(t)
	workflow := b.workflow("Studio Portrait")
	picture := func() string {
		files, _ := b.run(workflow)
		_, data := b.made(files[0])
		return string(data)
	}
	first := picture()
	if picture() != first {
		t.Error("the same seed gave another picture")
	}
	set(workflow, "6", "seed", 99)
	second := picture()
	if second == first {
		t.Error("a new seed gave the same picture")
	}
	set(workflow, "3", "text", "a cat by the window")
	if third := picture(); third == first || third == second {
		t.Error("a new prompt gave the same picture")
	}
	set(workflow, "5", "batch_size", 4)
	set(workflow, "3", "text", "something nobody has painted")
	files, _ := b.run(workflow)
	names := map[any]bool{}
	for _, file := range files {
		names[file["filename"]] = true
	}
	if len(files) != 4 || len(names) != 4 {
		t.Errorf("a batch of 4: %v", files)
	}
}

func TestManyStepsDoNotFloodTheApp(t *testing.T) {
	b := newBench(t)
	workflow := b.workflow("Red Cabin")
	for _, steps := range []int{1, 59, 61, 10000} {
		set(workflow, "6", "steps", steps)
		if _, previews := b.run(workflow); len(previews) == 0 || len(previews) > 31 {
			t.Errorf("%d steps showed %d previews", steps, len(previews))
		}
	}
}

func TestARunCanBeStopped(t *testing.T) {
	b := newBench(t)
	b.demo.tempo = 1
	workflow := b.workflow("Studio Portrait")
	client, first, second := newID(), newID(), newID()
	from := b.listen(client)
	b.next(from)
	for _, id := range []string{first, second} {
		b.ask(200, "POST", "/prompt", map[string]any{"prompt": workflow, "client_id": client, "prompt_id": id})
	}
	for b.next(from).event != "progress_state" {
	}
	queue := b.ask(200, "GET", "/queue", nil)
	if len(queue["queue_running"].([]any)) != 1 || len(queue["queue_pending"].([]any)) != 1 {
		t.Fatalf("queue: %v", queue)
	}
	b.ask(200, "POST", "/queue", map[string]any{"delete": []string{second}})
	b.ask(200, "POST", "/interrupt", map[string]any{"prompt_id": second}) // that one is not running
	b.ask(200, "POST", "/interrupt", map[string]any{"prompt_id": first})
	for {
		h := b.next(from)
		if h.event == "execution_success" {
			t.Fatal("it went on")
		}
		if h.event == "execution_interrupted" {
			break
		}
	}
	entry := b.ask(200, "GET", "/history/"+first, nil)[first].(map[string]any)
	messages := entry["status"].(map[string]any)["messages"].([]any)
	if last := messages[len(messages)-1].([]any)[0]; last != "execution_interrupted" {
		t.Errorf("history says %v", last)
	}
	if queue := b.ask(200, "GET", "/queue", nil); len(queue["queue_pending"].([]any)) != 0 {
		t.Errorf("queue: %v", queue)
	}
}

func TestWrongWorkflowsAreRefused(t *testing.T) {
	b := newBench(t)
	refusal := func(change func(map[string]any)) map[string]any {
		workflow := b.workflow("Studio Portrait")
		change(workflow)
		return b.ask(400, "POST", "/prompt", map[string]any{"prompt": workflow})
	}
	got := refusal(func(w map[string]any) { set(w, "1", "ckpt_name", "other.safetensors") })
	if kind := dig(got, "node_errors", "1", "errors", 0, "type"); kind != "value_not_in_list" {
		t.Errorf("another model: %v", got)
	}
	if input := dig(got, "node_errors", "1", "errors", 0, "extra_info", "input_name"); input != "ckpt_name" {
		t.Errorf("another model: %v", got)
	}
	got = refusal(func(w map[string]any) { w["1"].(map[string]any)["class_type"] = "SomebodysLoader" })
	if kind := dig(got, "error", "type"); kind != "missing_node_type" {
		t.Errorf("an unknown node: %v", got)
	}
	got = refusal(func(w map[string]any) { delete(w, "8") })
	if kind := dig(got, "error", "type"); kind != "prompt_no_outputs" {
		t.Errorf("no output: %v", got)
	}
	got = refusal(func(w map[string]any) { set(w, "6", "steps", 0) })
	if kind := dig(got, "node_errors", "6", "errors", 0, "type"); kind != "value_smaller_than_min" {
		t.Errorf("no steps: %v", got)
	}
	got = refusal(func(w map[string]any) { set(w, "7", "samples", []any{"7", 0}) })
	if kind := dig(got, "error", "type"); kind != "invalid_prompt" {
		t.Errorf("a circle: %v", got)
	}
	refusal(func(w map[string]any) { w["9"] = nil })
}

func TestTheQueueHasAnEnd(t *testing.T) {
	d := newDemo(1) // nobody works
	workflow, _ := check(sample(t, "Red Cabin"), nil)
	accepted := 0
	for range 100 {
		if _, ok := d.enqueue(newID(), "", workflow); ok {
			accepted++
		}
	}
	if accepted != mostWaiting {
		t.Errorf("%d prompts wait", accepted)
	}
}

func TestOldRunsAreForgotten(t *testing.T) {
	d := newDemo(1)
	workflow, _ := check(sample(t, "Red Cabin"), nil)
	for i := range keptResults + 50 {
		r := &run{id: fmt.Sprint(i), number: i, plan: workflow}
		d.keep(d.results(workflow.graph.wish("8")), workflow.graph["8"])
		d.settle(r, map[string]any{}, true)
	}
	if len(d.history) != keptRuns || len(d.past) != keptRuns || len(d.made) != keptResults || len(d.order) != keptResults {
		t.Errorf("%d runs, %d files", len(d.history), len(d.made))
	}
}

func sample(t *testing.T, name string) graph {
	t.Helper()
	var g graph
	decoder := json.NewDecoder(bytes.NewReader(sampleFile(name)))
	decoder.UseNumber()
	if err := decoder.Decode(&g); err != nil {
		t.Fatal(err)
	}
	return g
}

// MARK: Files

func (b *bench) upload(path, name string, data []byte) (int, map[string]any) {
	b.t.Helper()
	var body bytes.Buffer
	form := multipart.NewWriter(&body)
	_ = form.WriteField("type", "input")
	field := "image"
	if strings.HasSuffix(path, "assets") {
		field = "file"
	}
	part, _ := form.CreateFormFile(field, name)
	_, _ = part.Write(data)
	_ = form.Close()
	status, _, raw := b.send("POST", path, testToken, form.FormDataContentType(), &body)
	var said map[string]any
	_ = json.Unmarshal(raw, &said)
	return status, said
}

func TestUploadsStayInMemory(t *testing.T) {
	b := newBench(t)
	photo, _ := content.ReadFile("content/full/horse.jpg")
	before := len(b.ask(200, "GET", "/api/assets?include_tags=input", nil)["assets"].([]any))
	status, asset := b.upload("/api/assets", "../../My Photo.JPG", photo)
	if status != 201 || strings.ContainsAny(asset["loader_path"].(string), "/\\") || asset["mime_type"] != "image/jpeg" {
		t.Fatalf("%d %v", status, asset)
	}
	name, id := asset["loader_path"].(string), asset["id"].(string)
	all := b.ask(200, "GET", "/api/assets?include_tags=input", nil)["assets"].([]any)
	if len(all) != before+1 || all[0].(map[string]any)["id"] != id {
		t.Errorf("%d files, the first is %v", len(all), all[0])
	}

	// It can be used at once.
	var workflow map[string]any
	_ = json.Unmarshal([]byte(templates["image"]), &workflow)
	set(workflow, "2", "image", name)
	files, previews := b.run(workflow)
	if _, data := b.made(files[0]); bytes.Equal(data, photo) || len(previews) == 0 {
		t.Error("the picture came back as it was")
	}

	renamed := b.ask(200, "PUT", "/api/assets/"+id, map[string]any{"name": "Beach.jpg"})
	if renamed["name"] != "Beach.jpg" || renamed["loader_path"] != name {
		t.Errorf("renamed: %v", renamed)
	}
	if status, _, data := b.send("GET", "/api/assets/"+id+"/content?disposition=inline", testToken, "", nil); status != 200 || !bytes.Equal(data, photo) {
		t.Errorf("content: %d", status)
	}
	b.ask(204, "DELETE", "/api/assets/"+id, nil)
	b.ask(404, "GET", "/api/assets/"+id, nil)
	b.ask(409, "DELETE", "/api/assets/demo-01", nil)

	if status, said := b.upload("/upload/image", "notes.txt", []byte("words")); status != 400 {
		t.Errorf("a text: %d %v", status, said)
	}
	if status, said := b.upload("/upload/image", "huge.jpg", make([]byte, uploadLimit+1)); status != 413 {
		t.Errorf("13 MB: %d %v", status, said)
	}
}

func TestUploadsAreForgotten(t *testing.T) {
	b := newBench(t)
	for i := range 6 {
		if status, said := b.upload("/upload/image", fmt.Sprintf("%d.jpg", i), make([]byte, uploadLimit-100)); status != 200 {
			t.Fatalf("%d %v", status, said)
		}
	}
	total := 0
	for _, f := range b.demo.inputs.uploads {
		total += len(f.data)
	}
	if total > uploadsLimit || total == 0 {
		t.Errorf("%d bytes are kept", total)
	}
	b.demo.inputs.forget(time.Now().Add(uploadLife + time.Second))
	if len(b.demo.inputs.uploads) != 0 {
		t.Error("uploads stay")
	}
}

func TestVideosCanBeReadInParts(t *testing.T) {
	b := newBench(t)
	r, _ := http.NewRequest("GET", b.server.URL+"/view?filename=jellyfish.mp4&type=input", nil)
	r.Header.Set("Authorization", "Bearer "+testToken)
	r.Header.Set("Range", "bytes=0-1")
	answer, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer answer.Body.Close()
	if answer.StatusCode != 206 || !strings.HasPrefix(answer.Header.Get("Content-Range"), "bytes 0-1/") {
		t.Errorf("%d %v", answer.StatusCode, answer.Header)
	}
}

func TestLibrariesAreComplete(t *testing.T) {
	for i := range library {
		p := &library[i]
		for folder, side := range map[string]int{"full": max(p.Width, p.Height), "small": previewSide} {
			file := stored(folder + "/" + p.Name + ".jpg")
			if file == nil {
				t.Fatalf("%s has no %s", p.Name, folder)
			}
			c, _, err := image.DecodeConfig(file)
			if err != nil || max(c.Width, c.Height) != side {
				t.Errorf("%s/%s: %d × %d, %v", folder, p.Name, c.Width, c.Height, err)
			}
		}
	}
	for _, f := range newInputs().list() {
		if f.open() == nil || stored(f.small) == nil || f.larger != "" && stored(f.larger) == nil {
			t.Errorf("%s is missing", f.name)
		}
	}
	for _, name := range anything {
		if pictureNamed(name) == nil {
			t.Errorf("no picture %s", name)
		}
	}
	for model, name := range modelPictures {
		if stored("small/"+name+".jpg") == nil {
			t.Errorf("no picture for %s", model)
		}
	}
	files := newInputs().pictures()
	for _, name := range samples {
		if _, wrong := check(sample(t, name), files); wrong != nil {
			t.Errorf("%s: %+v", name, wrong)
		}
	}
}

func TestModelsAndNodes(t *testing.T) {
	b := newBench(t)
	info := b.ask(200, "GET", "/object_info", nil)
	if len(info) != len(classes) {
		t.Errorf("%d classes", len(info))
	}
	if names := dig(info, "CheckpointLoaderSimple", "input", "required", "ckpt_name", 0); len(names.([]any)) != 3 {
		t.Errorf("checkpoints: %v", names)
	}
	if most := dig(info, "KSampler", "input", "required", "seed", 1, "max"); most.(float64) < 1e19 {
		t.Errorf("seeds go up to %v", most)
	}
	for _, path := range []string{"/models/checkpoints", "/models/clip", "/models/unet", "/experiment/models", "/experiment/models/loras", "/models/embeddings"} {
		if status, _, data := b.send("GET", path, testToken, "", nil); status != 200 || data[0] != '[' {
			t.Errorf("%s: %d %s", path, status, data)
		}
	}
	status, head, _ := b.send("GET", "/api/experiment/models/preview/checkpoints/0/flux1-dev-fp8.safetensors", testToken, "", nil)
	if status != 200 || head.Get("Content-Type") != "image/jpeg" {
		t.Errorf("preview: %d", status)
	}
	stats := b.ask(200, "GET", "/system_stats", nil)
	if name, _ := dig(stats, "devices", 0, "name").(string); !strings.Contains(name, "Demo") {
		t.Errorf("the card is called %s", name)
	}
	if status, _, data := b.send("GET", "/userdata/workflows%2FRed%20Cabin.json", testToken, "", nil); status != 200 || !json.Valid(data) {
		t.Errorf("userdata: %d", status)
	}
}
