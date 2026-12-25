package main

import (
	"bufio"
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
)

const testSystem = `You are the Agent in Comfy Portal, an app that drives ComfyUI servers.
Current workflow: "Studio Portrait" id 1A2B (8 nodes; the first 24 follow, workflow_inspect has all).
  Node 1 (Load Checkpoint / CheckpointLoaderSimple): ckpt_name=sd_xl_base_1.0.safetensors
  Node 4 (Negative Prompt / CLIPTextEncode): text=blurry, watermark, text
  Node 3 (Prompt / CLIPTextEncode): text=Studio portrait of a woman in a black turtleneck, one thin line of light along her face, graphite background, 85 mm
  Node 5 (Size / EmptyLatentImage): batch_size=1, height=1152, width=896
  Node 8 (Save Image / SaveImage): filename_prefix=Portrait`

// app answers the tools the way the app does.
func app(c toolCall) string {
	if c.name == "server_models" {
		var about struct{ Folder string }
		_ = json.Unmarshal([]byte(c.arguments), &about)
		raw, _ := json.Marshal(map[string]any{"ok": true, "folder": about.Folder, "models": models[about.Folder], "workflow_check": map[string]any{"all_present": true}})
		return string(raw)
	}
	return map[string]string{
		"queue_inspect": `{"ok":true,"running":[],"server_queue":{"running_count":0,"pending_count":0},"recent_jobs":[{"workflow_title":"Studio Portrait","phase":"completed"}]}`,
		"comfy_api":     `{"ok":true,"status":200,"body":{"devices":[{"vram_free":22119487897,"vram_total":25769803776}]}}`,
		"workflow_run":  `{"ok":true,"job_id":"J1"}`,
		"workflow_edit": `{"ok":true,"applied":[{}]}`,
		"queue_cancel":  `{"ok":true,"stopped":["J1"]}`,
	}[c.name]
}

type spoken struct {
	text  string
	tools []string
	calls []toolCall
}

// talk asks a question over HTTP and runs the tools until the assistant is done.
func (b *bench) talk(question, format string) []spoken {
	b.t.Helper()
	var out []spoken
	chat := []map[string]any{{"role": "system", "content": testSystem}, {"role": "user", "content": question}}
	input := []map[string]any{{"role": "user", "content": []map[string]any{{"type": "input_text", "text": question}}}}
	for range 8 {
		var said spoken
		if format == "responses" {
			said = b.stream("/v1/responses", map[string]any{"model": "x", "stream": true, "instructions": testSystem, "input": input})
		} else {
			said = b.stream("/v1/chat/completions", map[string]any{"model": "x", "stream": true, "messages": chat})
		}
		out = append(out, said)
		if len(said.calls) == 0 {
			return out
		}
		var calls, results, outputs []map[string]any
		for _, c := range said.calls {
			answer := app(c)
			if answer == "" {
				b.t.Fatalf("%q calls %s, which the app does not have", question, c.name)
			}
			calls = append(calls, map[string]any{"id": c.id, "type": "function", "function": map[string]any{"name": c.name, "arguments": c.arguments}})
			results = append(results, map[string]any{"role": "tool", "tool_call_id": c.id, "content": answer})
			input = append(input, map[string]any{"type": "function_call", "call_id": c.id, "name": c.name, "arguments": c.arguments})
			outputs = append(outputs, map[string]any{"type": "function_call_output", "call_id": c.id, "output": answer})
		}
		chat = append(append(chat, map[string]any{"role": "assistant", "content": said.text, "tool_calls": calls}), results...)
		input = append(input, outputs...)
	}
	b.t.Fatalf("%q never ends", question)
	return nil
}

func (b *bench) stream(path string, body any) (said spoken) {
	b.t.Helper()
	raw, _ := json.Marshal(body)
	status, head, data := b.send("POST", path, testToken, "application/json", bytes.NewReader(raw))
	if status != 200 || head.Get("Content-Type") != "text/event-stream" {
		b.t.Fatalf("%s: %d %s", path, status, data)
	}
	done := false
	for line := range strings.Lines(string(data)) {
		line, ok := strings.CutPrefix(strings.TrimSpace(line), "data: ")
		if !ok {
			continue
		}
		if line == "[DONE]" {
			done = true
			continue
		}
		var event map[string]any
		if err := json.Unmarshal([]byte(line), &event); err != nil {
			b.t.Fatal(err)
		}
		if text, ok := dig(event, "choices", 0, "delta", "content").(string); ok {
			said.text += text
		}
		calls, _ := dig(event, "choices", 0, "delta", "tool_calls").([]any)
		for i := range calls {
			said.add(dig(calls[i], "id"), dig(calls[i], "function", "name"), dig(calls[i], "function", "arguments"))
		}
		switch event["type"] {
		case "response.output_text.delta":
			said.text += event["delta"].(string)
		case "response.output_item.done":
			if dig(event, "item", "type") == "function_call" {
				said.add(dig(event, "item", "call_id"), dig(event, "item", "name"), dig(event, "item", "arguments"))
			}
		case "response.completed":
			done = true
		}
	}
	if !done || said.text == "" && len(said.calls) == 0 {
		b.t.Fatalf("no end: %s", data)
	}
	return said
}

func (s *spoken) add(id, name, arguments any) {
	s.calls = append(s.calls, toolCall{id.(string), name.(string), arguments.(string)})
	s.tools = append(s.tools, name.(string))
}

func TestTheAssistantFollowsItsScripts(t *testing.T) {
	b := newBench(t)
	for _, c := range []struct {
		question string
		tools    string
		ends     string
	}{
		{"Run my last workflow", "queue_inspect workflow_run", "I started"},
		{"Tune the prompt", "workflow_edit", "undo"},
		{"Check the server and GPU", "comfy_api queue_inspect", "20.6 GB are free"},
		{"Show available models", "server_models server_models server_models", "flux1-dev-fp8"},
		{"switch the model and run it again", "server_models workflow_edit workflow_run", "I started it again"},
		{"Use Flux please", "server_models workflow_edit workflow_run", "I started it again"},
		{"Make a picture of a cat by the window", "workflow_edit workflow_run", "I started the workflow"},
		{"draw a red cabin!", "workflow_edit workflow_run", "I started the workflow"},
		{"Create an image of a dragon", "", "no picture of that"},
		{"make it again", "queue_inspect workflow_run", "I started"},
		{"Why did my run fail?", "queue_inspect server_models", "nothing wrong"},
		{"what is in the queue?", "queue_inspect", "Nothing is in the queue"},
		{"Stop it", "queue_cancel", "Stopped"},
		{"Hello", "", "scripted"},
		{"Thanks!", "", "welcome"},
		{"Tell me about tax law", "", "I follow a script"},
	} {
		for _, format := range []string{"completions", "responses"} {
			var tools []string
			said := b.talk(c.question, format)
			for _, s := range said {
				tools = append(tools, s.tools...)
			}
			if got := strings.Join(tools, " "); got != c.tools {
				t.Errorf("%q (%s) calls %q, want %q", c.question, format, got, c.tools)
			}
			if last := said[len(said)-1].text; !strings.Contains(last, c.ends) {
				t.Errorf("%q (%s) ends with %q", c.question, format, last)
			}
		}
	}
}

func TestEditsFitTheServer(t *testing.T) {
	b := newBench(t)
	edit := func(question string) (node, key, value string) {
		for _, said := range b.talk(question, "completions") {
			for _, c := range said.calls {
				if c.name == "workflow_edit" {
					var a struct {
						Changes []struct {
							Node  string `json:"node_id"`
							Key   string `json:"input_key"`
							Value string `json:"value"`
						} `json:"changes"`
					}
					_ = json.Unmarshal([]byte(c.arguments), &a)
					return a.Changes[0].Node, a.Changes[0].Key, a.Changes[0].Value
				}
			}
		}
		return
	}
	if node, key, value := edit("switch the model"); node != "1" || key != "ckpt_name" || value != "flux1-dev-fp8.safetensors" {
		t.Errorf("model: %s %s %s", node, key, value)
	}
	node, key, value := edit("Tune the prompt")
	if node != "3" || key != "text" {
		t.Errorf("prompt: %s %s", node, key)
	}
	before, after := matching(sampleWish(t, "Studio Portrait").prompt), matching(value)
	if before[0] == after[0] {
		t.Error("the new prompt has the same picture")
	}
	// Each version shows something else, and all of them come round again.
	for _, subject := range versions {
		seen := map[string]bool{}
		prompt := subject.list[len(subject.list)-1].prompt
		for range subject.list {
			prompt = better(prompt).prompt
			seen[matching(prompt)[0].Name] = true
		}
		if len(seen) != len(subject.list) {
			t.Errorf("%s: %v", subject.subject, seen)
		}
	}
	prompt := "a cat"
	for range 5 {
		next := better(prompt).prompt
		if next == prompt {
			t.Errorf("%q stays", prompt)
		}
		prompt = next
	}
}

func sampleWish(t *testing.T, name string) wish {
	g := sample(t, name)
	for id, n := range g {
		if classes[n.Class].saves {
			return g.wish(id)
		}
	}
	return wish{}
}

func TestSamplesShowMoreThanOnePicture(t *testing.T) {
	for name, count := range map[string]int{"Studio Portrait": 3, "Night Street": 2, "Red Cabin": 3} {
		if got := len(matching(sampleWish(t, name).prompt)); got != count {
			t.Errorf("%s has %d pictures", name, got)
		}
	}
}

func TestTheAssistantSaysWhatWentWrong(t *testing.T) {
	for _, c := range []struct{ question, tool, ends string }{
		{"Run my last workflow", "workflow_run", "The run didn’t start. The server is offline."},
		{"Tune the prompt", "workflow_edit", "I couldn’t change the prompt. The server is offline."},
		{"Check the server", "comfy_api", "The server didn’t answer. The server is offline."},
	} {
		turn := &turn{system: testSystem, asked: c.question, step: 2, receipts: []receipt{{"1", c.tool, map[string]any{"ok": false, "error": "The server is offline."}}}}
		if said := turn.answer(); said.text != c.ends {
			t.Errorf("%q: %q", c.question, said.text)
		}
	}
	lost := &turn{system: "This server currently has no workflows.", asked: "Run my last workflow"}
	if said := lost.answer(); len(said.calls) > 0 {
		t.Errorf("without a workflow: %v", said)
	}
}

func TestQuestionsWithoutAStream(t *testing.T) {
	b := newBench(t)
	got := b.ask(200, "POST", "/v1/chat/completions", map[string]any{"model": "x", "messages": []map[string]any{{"role": "user", "content": "Reply with OK."}}})
	if text := dig(got, "choices", 0, "message", "content"); text != "OK" {
		t.Errorf("chat completions: %v", got)
	}
	got = b.ask(200, "POST", "/v1/responses", map[string]any{"model": "x", "input": "Reply with OK."})
	if text := dig(got, "output", 0, "content", 0, "text"); text != "OK" {
		t.Errorf("responses: %v", got)
	}
	got = b.ask(200, "POST", "/v1/chat/completions", map[string]any{"messages": []map[string]any{
		{"role": "system", "content": "Summarize the quoted conversation for continuation."}, {"role": "user", "content": "User: Run my last workflow"},
	}})
	if text, _ := dig(got, "choices", 0, "message", "content").(string); !strings.Contains(text, "nothing is open") {
		t.Errorf("summary: %v", got)
	}
	got = b.ask(200, "GET", "/v1/models", nil)
	if id := dig(got, "data", 0, "id"); id != chatModel {
		t.Errorf("models: %v", got)
	}
	got = b.ask(404, "POST", "/v1/messages", map[string]any{})
	if text, _ := dig(got, "error", "message").(string); !strings.Contains(text, "OpenAI compatible") {
		t.Errorf("another format: %v", got)
	}
	b.ask(400, "POST", "/v1/chat/completions", []int{1})
}

func TestPhotosInAConversationAreSkipped(t *testing.T) {
	b := newBench(t)
	photo := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(make([]byte, 8<<20))
	said := b.stream("/v1/chat/completions", map[string]any{"stream": true, "messages": []map[string]any{
		{"role": "system", "content": testSystem},
		{"role": "user", "content": []map[string]any{{"type": "text", "text": "Hello"}, {"type": "image_url", "image_url": map[string]any{"url": photo}}}},
	}})
	if !strings.Contains(said.text, "scripted") {
		t.Errorf("%q", said.text)
	}
}

func TestLongStringsAreCut(t *testing.T) {
	letters := []rune("ab\"\\/\n\u00e9\u65e5\U0001F600 u0041\x01")
	random := rand.New(rand.NewPCG(1, 2))
	for range 3000 {
		text := make([]rune, random.IntN(60))
		for i := range text {
			text[i] = letters[random.IntN(len(letters))]
		}
		var raw []byte
		if random.IntN(2) == 0 {
			raw, _ = json.Marshal(map[string]any{string(text): []any{string(text), 1, string(text)}, "end": "x"})
		} else { // everything as \u0000
			var b strings.Builder
			for _, unit := range slices.Collect(func(yield func(uint16) bool) {
				for _, r := range text {
					if r < 0x10000 && !yield(uint16(r)) {
						return
					}
				}
			}) {
				fmt.Fprintf(&b, "\\u%04x", unit)
			}
			raw = []byte(`{"a":"` + b.String() + `","end":"x"}`)
		}
		cut, err := io.ReadAll(&shortStrings{from: bufio.NewReaderSize(bytes.NewReader(raw), 16), limit: 20})
		if err != nil {
			t.Fatal(err)
		}
		var object map[string]any
		if err := json.Unmarshal(cut, &object); err != nil || object["end"] != "x" {
			t.Fatalf("%s\nbecame %s: %v", raw, cut, err)
		}
		if len(raw) < 20 && !bytes.Equal(raw, cut) {
			t.Fatalf("%s\nbecame %s", raw, cut)
		}
	}
}
