package main

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
)

// What the assistant says and does. No model answers here: it looks for a few words in the question and follows one of
// the scripts below. The tools it calls are the app's own, so everything they do is real, on this server.

type toolCall struct {
	id, name, arguments string
}

type answer struct {
	text  string
	calls []toolCall
}

func say(text string, calls ...toolCall) answer { return answer{text, calls} }

func call(name string, arguments map[string]any) toolCall {
	raw, _ := json.Marshal(arguments)
	return toolCall{"call_" + newID()[:13], name, string(raw)}
}

// turn is what the assistant knows when it is asked: the app's description of the server, the last question, and what
// came back from the tools it called for that question.
type turn struct {
	system   string
	asked    string
	step     int // rounds of tools since the question
	receipts []receipt
}

type receipt struct {
	id, tool string
	said     map[string]any
}

const examples = "- **Run my last workflow**\n- **Tune the prompt**\n- **Make a picture of a cat by the window**\n- **Switch the model and run it again**\n- **Check the server and GPU**\n- **Show available models**"

func (t *turn) answer() answer {
	switch {
	case strings.HasPrefix(t.system, "Summarize the quoted conversation"):
		return say("The user is trying the sample assistant of the demo server. Everything they asked for is done, and nothing is open.")
	case strings.HasPrefix(t.asked, "Reply with OK"):
		return say("OK")
	}
	words := wordsOf(t.asked)
	has := func(any ...string) bool {
		return slices.ContainsFunc(any, func(word string) bool { return words[word] })
	}
	models := has("model", "models", "checkpoint", "checkpoints", "lora", "loras", "flux", "qwen", "sdxl", "sd")
	switch {
	case has("fail", "failed", "wrong", "error", "errors", "missing", "problem", "broken"):
		return t.explain()
	case has("stop", "cancel", "abort", "interrupt"):
		return t.stop()
	case models && has("show", "list", "what", "which", "available", "have"):
		return t.models()
	case models && has("switch", "change", "swap", "use", "try", "another", "other", "different", "replace"):
		return t.swap()
	case has("tune", "prompt", "improve", "better", "rewrite", "warmer"):
		return t.tune()
	case t.subject() != "":
		return t.paint()
	case models:
		return t.models()
	case has("queue", "running", "waiting", "progress", "status", "ready", "done"):
		return t.queue()
	case has("server", "gpu", "vram", "memory", "check", "online"):
		return t.check()
	case has("run", "rerun", "again", "generate", "start", "go", "make", "create", "render"):
		return t.run()
	case has("thanks", "thank", "thx", "great", "nice", "cool"):
		return say("You’re welcome. Say **run it** for another one.")
	case has("hi", "hello", "hey", "help", "who", "can", "what"):
		return say("Hi! I’m the sample assistant of this demo server. My replies are scripted, no AI model is behind them, but what I do in the app is real.\n\nTry one of these:\n" + examples)
	}
	return say("I follow a script on this demo server, so I can’t answer that. With an AI provider of your own, the Agent understands any request.\n\nThis is what I can show you:\n" + examples)
}

// MARK: Scripts

func (t *turn) run() answer {
	if t.workflow() == "" {
		return say("There is no workflow here yet. Open **Workflows** and pull down to get the samples from this server.")
	}
	switch t.step {
	case 0:
		return say("I’ll look at the queue, then start it.", call("queue_inspect", map[string]any{"history_limit": 3}))
	case 1:
		return say("", call("workflow_run", map[string]any{"workflow": "active"}))
	}
	return t.started(fmt.Sprintf("I started **%s**. The preview gets sharper as it goes, and the finished %s goes to your Gallery.", t.workflow(), t.product()))
}

// started says so, or why the run did not start.
func (t *turn) started(text string) answer {
	if fault := t.fault("workflow_run"); fault != "" {
		return say("The run didn’t start. " + fault)
	}
	return say(text)
}

func (t *turn) tune() answer {
	id, now := t.setting("CLIPTextEncode", "text")
	if id == "" {
		return say("This workflow has no prompt I could change. Open one that has, such as **Studio Portrait**, and ask me again.")
	}
	if t.step == 0 {
		better := better(now)
		return say("I’ll keep the subject and change the light.", call("workflow_edit", map[string]any{
			"workflow": "active", "reason": better.what,
			"changes": []map[string]any{{"node_id": id, "input_key": "text", "value": better.prompt}},
		}))
	}
	if fault := t.fault("workflow_edit"); fault != "" {
		return say("I couldn’t change the prompt. " + fault)
	}
	return say("The new prompt is in **" + t.workflow() + "**. You can undo it above.\n\nSay **run it** to see the difference.")
}

var pictureOf = regexp.MustCompile(`(?i)\b(?:make|create|generate|draw|paint|render|imagine|show)\s+(?:me\s+)?(?:an?\s+|the\s+)?(?:new\s+)?(?:(picture|image|photo|drawing|painting|portrait)\s+(?:of|with|showing)\s+)?(.{3,})`)

// subject is what somebody wants to see: "a cat by the window" in "Make a picture of a cat by the window".
func (t *turn) subject() string {
	found := pictureOf.FindStringSubmatch(t.asked)
	if found == nil {
		return ""
	}
	subject := strings.TrimRight(strings.TrimSpace(found[2]), ".!?")
	if best, _ := fitting(subject); best == nil && found[1] == "" {
		return "" // "make it again" is no subject
	}
	return subject
}

func (t *turn) paint() answer {
	id, _ := t.setting("CLIPTextEncode", "text")
	if id == "" || t.product() != "picture" || strings.Contains(t.system, "/ LoadImage)") {
		return say("This workflow doesn’t make a picture from words. Open one that does, such as **Studio Portrait**, and ask me again.")
	}
	subject := []rune(t.subject())
	if best, _ := fitting(string(subject)); best == nil {
		return say("This demo server has no picture of that. Ask for a cat, a kingfisher, a red cabin, a street in the rain, a koi, a lighthouse or a statue.")
	}
	switch t.step {
	case 0:
		return say("I’ll put that into the prompt and run it.", call("workflow_edit", map[string]any{
			"workflow": "active", "reason": "What you asked for",
			"changes": []map[string]any{{"node_id": id, "input_key": "text", "value": strings.ToUpper(string(subject[:1])) + string(subject[1:])}},
		}))
	case 1:
		if fault := t.fault("workflow_edit"); fault != "" {
			return say("I couldn’t change the prompt. " + fault)
		}
		return say("", call("workflow_run", map[string]any{"workflow": "active"}))
	}
	return t.started("The new prompt is in, and I started the workflow. The preview gets sharper as it goes, and the finished picture goes to your Gallery.")
}

func (t *turn) swap() answer {
	folder, key := "checkpoints", "ckpt_name"
	id, now := t.setting("CheckpointLoaderSimple", key)
	if id == "" {
		folder, key = "diffusion_models", "unet_name"
		id, now = t.setting("UNETLoader", key)
	}
	if id == "" {
		return say("This workflow has no model I could switch. Open **Studio Portrait** and ask me again.")
	}
	next := following(models[folder], now)
	for word, name := range map[string]string{"flux": "flux1-dev-fp8.safetensors", "qwen": "qwen_image_fp8.safetensors", "sdxl": "sd_xl_base_1.0.safetensors"} {
		if strings.Contains(strings.ToLower(t.asked), word) && folder == "checkpoints" {
			next = name
		}
	}
	switch t.step {
	case 0:
		return say("I’ll see which models are on the server.", call("server_models", map[string]any{"folder": folder}))
	case 1:
		if next == now {
			return say("**" + t.workflow() + "** already uses `" + now + "`. Say **run it** to start it.")
		}
		return say("", call("workflow_edit", map[string]any{
			"workflow": "active", "reason": "Use another model that is on this server",
			"changes": []map[string]any{{"node_id": id, "input_key": key, "value": next}},
		}))
	case 2:
		if fault := t.fault("workflow_edit"); fault != "" {
			return say("I couldn’t switch the model. " + fault)
		}
		return say("", call("workflow_run", map[string]any{"workflow": "active"}))
	}
	// By now the app describes the workflow with its new model.
	return t.started(fmt.Sprintf("**%s** now uses `%s`, and I started it again. The result goes to your Gallery, and you can undo the change above.", t.workflow(), now))
}

func (t *turn) check() answer {
	if t.step == 0 {
		return say("One moment, I’ll ask the server.",
			call("comfy_api", map[string]any{"path": "/system_stats"}), call("queue_inspect", map[string]any{"history_limit": 1}))
	}
	if fault := t.fault("comfy_api"); fault != "" {
		return say("The server didn’t answer. " + fault)
	}
	free, _ := dig(t.receipt("comfy_api"), "body", "devices", 0, "vram_free").(float64)
	total, _ := dig(t.receipt("comfy_api"), "body", "devices", 0, "vram_total").(float64)
	text := "The server is online."
	if total > 0 {
		text += fmt.Sprintf(" Its card has %.0f GB of video memory, and %.1f GB are free.", total/gib, free/gib)
	}
	return say(text + " " + t.load() + "\n\nThis is a demo server: the card is made up, and all results were prepared before.")
}

// load is one sentence about the queue.
func (t *turn) load() string {
	running, _ := dig(t.receipt("queue_inspect"), "server_queue", "running_count").(float64)
	waiting, _ := dig(t.receipt("queue_inspect"), "server_queue", "pending_count").(float64)
	switch {
	case running == 0 && waiting == 0:
		return "Nothing is in the queue."
	case waiting == 0:
		return "One run is in progress."
	}
	return fmt.Sprintf("One run is in progress and %.0f more waiting.", waiting)
}

func (t *turn) queue() answer {
	if t.step == 0 {
		return say("", call("queue_inspect", map[string]any{"history_limit": 3}))
	}
	if fault := t.fault("queue_inspect"); fault != "" {
		return say("I couldn’t read the queue. " + fault)
	}
	text := t.load()
	if title, ok := dig(t.receipt("queue_inspect"), "running", 0, "workflow_title").(string); ok {
		text += " It is **" + title + "**."
	} else if title, ok := dig(t.receipt("queue_inspect"), "recent_jobs", 0, "workflow_title").(string); ok {
		text += " The last run was **" + title + "**."
	}
	return say(text)
}

func (t *turn) models() answer {
	folders := []struct{ name, title string }{{"checkpoints", "Checkpoints"}, {"loras", "LoRAs"}, {"diffusion_models", "Video models"}}
	if t.step == 0 {
		var calls []toolCall
		for _, folder := range folders {
			calls = append(calls, call("server_models", map[string]any{"folder": folder.name}))
		}
		return say("", calls...)
	}
	var out strings.Builder
	out.WriteString("This server has:\n")
	for _, folder := range folders {
		for _, r := range t.receipts {
			names, _ := r.said["models"].([]any)
			if r.said["folder"] != folder.name || len(names) == 0 {
				continue
			}
			fmt.Fprintf(&out, "\n**%s**\n", folder.title)
			for _, name := range names {
				fmt.Fprintf(&out, "- `%v`\n", name)
			}
		}
	}
	out.WriteString("\nSay **switch the model and run it again** to try another one.")
	return say(out.String())
}

func (t *turn) explain() answer {
	if t.step == 0 {
		return say("I’ll check the last runs and the models.",
			call("queue_inspect", map[string]any{"history_limit": 3}), call("server_models", map[string]any{"check_workflow": "active"}))
	}
	last := t.receipt("queue_inspect")
	title, _ := dig(last, "recent_jobs", 0, "workflow_title").(string)
	if fault, ok := dig(last, "recent_jobs", 0, "error_message").(string); ok {
		return say("The last run of **" + title + "** stopped: " + fault)
	}
	if present, _ := dig(t.receipt("server_models"), "workflow_check", "all_present").(bool); !present {
		return say("A model of **" + t.workflow() + "** is not on this server. Say **switch the model and run it again**, and I’ll pick one that is.")
	}
	return say("I found nothing wrong. Every model of **" + t.workflow() + "** is on the server, and no run has failed.\n\nSay **run it** to start it.")
}

func (t *turn) stop() answer {
	if t.step == 0 {
		return say("", call("queue_cancel", map[string]any{"target": "running"}))
	}
	if stopped, _ := t.receipt("queue_cancel")["stopped"].([]any); len(stopped) > 0 {
		return say("Stopped.")
	}
	return say("Nothing was running.")
}

// MARK: Prompts

type version struct{ prompt, what string }

// Prompts this server has another picture for. Asking again goes on to the next one.
var versions = []struct {
	subject string
	list    []version
}{
	{"woman", []version{
		{"Portrait of a woman in soft amber light, burnt orange backdrop, rust knit sweater, in profile, 85 mm", "Warm amber light in front of an orange backdrop"},
		{"Studio portrait of a woman in a black turtleneck, one thin line of light along her face, graphite background, 85 mm", "One thin line of light in a graphite studio"},
	}},
	{"cabin", []version{
		{"A small red cabin under northern lights, deep snow, a clear winter night, high mountains, wide shot", "A winter night with northern lights"},
		{"A small red cabin at sunset, golden light on the snow, high mountains, long shadows, wide shot", "Golden light at sunset"},
		{"A small red cabin on a spring meadow, fresh grass, high mountains, soft morning light, wide shot", "A spring morning"},
	}},
	{"street", []version{
		{"A bicycle in a narrow lantern street at night after rain, wet stone, teal and amber light, 35 mm", "A bicycle under the lanterns"},
		{"A clear umbrella in a narrow lantern street at night after rain, wet stone, teal and amber light, 35 mm", "An umbrella under the lanterns"},
	}},
}

func better(prompt string) version {
	for _, subject := range versions {
		if !strings.Contains(strings.ToLower(prompt), subject.subject) {
			continue
		}
		at := slices.IndexFunc(subject.list, func(v version) bool { return v.prompt == prompt })
		return subject.list[(at+1)%len(subject.list)]
	}
	for _, more := range []string{"soft morning haze", "low golden light", "fine film grain"} {
		if !strings.Contains(prompt, more) {
			return version{strings.TrimRight(strings.TrimSpace(prompt), ".,") + ", " + more, "Add " + more}
		}
	}
	return version{strings.TrimSuffix(strings.TrimSuffix(prompt, ", fine film grain"), ", low golden light"), "Back to a plainer light"}
}

// following is the name after `now`, and the first one after the last.
func following(names []string, now string) string {
	return names[(slices.Index(names, now)+1)%len(names)]
}

// MARK: What the app says about itself

var currentWorkflow = regexp.MustCompile(`(?m)^Current workflow: "(.*)" id `)

func (t *turn) workflow() string {
	if found := currentWorkflow.FindStringSubmatch(t.system); found != nil {
		return found[1]
	}
	return ""
}

func (t *turn) product() string {
	if strings.Contains(t.system, "/ SaveVideo)") {
		return "video"
	}
	return "picture"
}

// setting finds the first node of a class and one of its values. Negative prompts are not what somebody wants to tune.
func (t *turn) setting(class, key string) (id, value string) {
	for line := range strings.Lines(t.system) {
		line = strings.TrimSpace(line)
		head, values, ok := strings.Cut(line, " / "+class+")")
		if !ok || !strings.HasPrefix(head, "Node ") || strings.Contains(strings.ToLower(head), "negative") {
			continue
		}
		id, _, _ = strings.Cut(strings.TrimPrefix(head, "Node "), " ")
		_, value, ok = strings.Cut(values, key+"=")
		if !ok {
			continue
		}
		if class != "CLIPTextEncode" { // a prompt has commas of its own, and is alone on its line
			value, _, _ = strings.Cut(value, ", ")
		}
		return id, value
	}
	return "", ""
}

func (t *turn) receipt(tool string) map[string]any {
	for i := len(t.receipts) - 1; i >= 0; i-- {
		if t.receipts[i].tool == tool {
			return t.receipts[i].said
		}
	}
	return nil
}

// fault is why a tool did not do what it was asked for, or nothing.
func (t *turn) fault(tool string) string {
	said := t.receipt(tool)
	if ok, _ := said["ok"].(bool); ok {
		return ""
	}
	if reason, _ := said["error"].(string); reason != "" {
		return reason
	}
	return "The app didn’t say why."
}

// dig follows keys and places into JSON.
func dig(value any, path ...any) any {
	for _, step := range path {
		switch step := step.(type) {
		case string:
			object, _ := value.(map[string]any)
			value = object[step]
		case int:
			list, _ := value.([]any)
			if step >= len(list) {
				return nil
			}
			value = list[step]
		}
	}
	return value
}
