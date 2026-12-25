package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"strings"
	"time"
)

// The assistant's addresses, in both of OpenAI's formats. /v1/chat/completions is what the app calls "OpenAI
// compatible", /v1/responses is "OpenAI Responses".

const (
	chatModel  = "comfy-portal-demo"
	longString = 64 << 10 // the rest of a longer string is dropped: it is a photo, and nobody here looks at it
	longChat   = 3 << 20
)

func (d *demo) chatModels(w http.ResponseWriter, _ *http.Request) {
	reply(w, http.StatusOK, map[string]any{"object": "list", "data": []map[string]any{
		{"id": chatModel, "object": "model", "created": samplesSaved.Unix(), "owned_by": "comfy-portal-demo"},
	}})
}

func (d *demo) otherFormats(w http.ResponseWriter, _ *http.Request) {
	refuse(w, http.StatusNotFound, "Choose “OpenAI compatible” as the API format for the demo server.")
}

// chatRequest is a request in either format. The fields of one are missing in the other.
type chatRequest struct {
	Stream       bool       `json:"stream"`
	Messages     []chatItem `json:"messages"`
	Instructions string     `json:"instructions"`
	Input        chatInput  `json:"input"`
}

type chatItem struct {
	Role    string    `json:"role"`
	Content chatWords `json:"content"`
	Calls   []struct {
		ID       string `json:"id"`
		Function struct {
			Name string `json:"name"`
		} `json:"function"`
	} `json:"tool_calls"`
	CallID string `json:"tool_call_id"`

	Type   string    `json:"type"`
	Call   string    `json:"call_id"`
	Name   string    `json:"name"`
	Output chatWords `json:"output"`
}

// chatWords is a text, or the first text in a list of parts. The parts after it are attachments.
type chatWords string

func (c *chatWords) UnmarshalJSON(raw []byte) error {
	if len(raw) > 0 && raw[0] == '[' {
		var parts []struct {
			Text string `json:"text"`
		}
		if err := json.Unmarshal(raw, &parts); err != nil {
			return err
		}
		for _, part := range parts {
			if part.Text != "" {
				*c = chatWords(part.Text)
				return nil
			}
		}
		return nil
	}
	return json.Unmarshal(raw, (*string)(c))
}

// chatInput is one question, or the whole conversation.
type chatInput []chatItem

func (c *chatInput) UnmarshalJSON(raw []byte) error {
	if len(raw) > 0 && raw[0] == '"' {
		item := chatItem{Role: "user"}
		*c = chatInput{item}
		return json.Unmarshal(raw, (*string)(&(*c)[0].Content))
	}
	return json.Unmarshal(raw, (*[]chatItem)(c))
}

// turn goes through the conversation and keeps what belongs to the last question.
func (r *chatRequest) turn() *turn {
	t := &turn{system: r.Instructions}
	calling := false
	heard := func(id string, text chatWords) {
		for i := range t.receipts {
			if t.receipts[i].id == id && t.receipts[i].said == nil {
				_ = json.Unmarshal([]byte(text), &t.receipts[i].said)
			}
		}
	}
	for _, item := range append(r.Messages, r.Input...) {
		wasCalling := calling
		calling = item.Type == "function_call"
		switch {
		case item.Role == "system" || item.Role == "developer":
			t.system = string(item.Content)
		case item.Role == "user":
			t.asked, t.step, t.receipts = strings.TrimSpace(string(item.Content)), 0, nil
		case item.Role == "tool":
			heard(item.CallID, item.Content)
		case item.Type == "function_call_output":
			heard(item.Call, item.Output)
		case calling:
			if !wasCalling {
				t.step++
			}
			t.receipts = append(t.receipts, receipt{id: item.Call, tool: item.Name})
		case len(item.Calls) > 0:
			t.step++
			for _, c := range item.Calls {
				t.receipts = append(t.receipts, receipt{id: c.ID, tool: c.Function.Name})
			}
		}
	}
	return t
}

func (d *demo) completions(w http.ResponseWriter, r *http.Request) {
	d.chat(w, r, &completionsVoice{id: "chatcmpl-" + newID()[:13]})
}

func (d *demo) responses(w http.ResponseWriter, r *http.Request) {
	d.chat(w, r, &responsesVoice{id: "resp_" + newID()[:13]})
}

// voice puts an answer into one of the formats.
type voice interface {
	whole(answer) any
	begin() []any
	piece(string) []any
	end(answer) []any
	last() string // a line after everything
}

func (d *demo) chat(w http.ResponseWriter, r *http.Request, v voice) {
	select {
	case d.chats <- struct{}{}:
		defer func() { <-d.chats }()
	case <-r.Context().Done():
		return
	case <-time.After(5 * time.Second):
		refuse(w, http.StatusServiceUnavailable, "The demo server is busy. Try again in a moment.")
		return
	}
	var asked chatRequest
	body := &io.LimitedReader{R: &shortStrings{from: bufio.NewReader(r.Body), limit: longString}, N: longChat}
	if err := json.NewDecoder(body).Decode(&asked); err != nil {
		var over *http.MaxBytesError
		if errors.As(err, &over) || body.N <= 0 {
			refuse(w, http.StatusRequestEntityTooLarge, "The conversation is too long for the demo server. Start over.")
		} else {
			refuse(w, http.StatusBadRequest, "This is not a request for a conversation.")
		}
		return
	}
	said := asked.turn().answer()
	if !asked.Stream {
		reply(w, http.StatusOK, v.whole(said))
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("X-Accel-Buffering", "no") // the proxy passes each piece on at once
	w.WriteHeader(http.StatusOK)
	flush := http.NewResponseController(w).Flush
	send := func(events []any) bool {
		for _, event := range events {
			raw, _ := json.Marshal(event)
			if _, err := w.Write([]byte("data: " + string(raw) + "\n\n")); err != nil {
				return false
			}
		}
		return flush() == nil
	}
	wait := func(span time.Duration) bool {
		select {
		case <-time.After(time.Duration(float64(span) * d.tempo)):
			return true
		case <-r.Context().Done():
			return false
		}
	}
	if !send(v.begin()) || !wait(500*time.Millisecond) {
		return
	}
	for text := []rune(said.text); len(text) > 0; {
		n := min(4, len(text))
		if !send(v.piece(string(text[:n]))) || !wait(18*time.Millisecond) {
			return
		}
		text = text[n:]
	}
	if len(said.calls) > 0 && !wait(250*time.Millisecond) {
		return
	}
	if send(v.end(said)) {
		_, _ = io.WriteString(w, v.last())
	}
}

// MARK: Chat completions

type completionsVoice struct{ id string }

func (v *completionsVoice) calls(a answer) []map[string]any {
	var list []map[string]any
	for i, c := range a.calls {
		list = append(list, map[string]any{"index": i, "id": c.id, "type": "function", "function": map[string]any{"name": c.name, "arguments": c.arguments}})
	}
	return list
}

func reason(a answer) string {
	if len(a.calls) > 0 {
		return "tool_calls"
	}
	return "stop"
}

func (v *completionsVoice) whole(a answer) any {
	said := map[string]any{"role": "assistant", "content": a.text}
	if len(a.calls) > 0 {
		said["tool_calls"] = v.calls(a)
	}
	return map[string]any{
		"id": v.id, "object": "chat.completion", "created": time.Now().Unix(), "model": chatModel,
		"choices": []map[string]any{{"index": 0, "message": said, "finish_reason": reason(a)}},
		"usage":   map[string]any{"prompt_tokens": 0, "completion_tokens": 0, "total_tokens": 0},
	}
}

func (v *completionsVoice) chunk(delta map[string]any, reason any) []any {
	return []any{map[string]any{
		"id": v.id, "object": "chat.completion.chunk", "created": time.Now().Unix(), "model": chatModel,
		"choices": []map[string]any{{"index": 0, "delta": delta, "finish_reason": reason}},
	}}
}

func (v *completionsVoice) begin() []any { return v.chunk(map[string]any{"role": "assistant"}, nil) }
func (v *completionsVoice) piece(text string) []any {
	return v.chunk(map[string]any{"content": text}, nil)
}

func (v *completionsVoice) end(a answer) []any {
	var events []any
	if len(a.calls) > 0 {
		events = v.chunk(map[string]any{"tool_calls": v.calls(a)}, nil)
	}
	return append(events, v.chunk(map[string]any{}, reason(a))...)
}

func (v *completionsVoice) last() string { return "data: [DONE]\n\n" }

// MARK: Responses

type responsesVoice struct{ id string }

func (v *responsesVoice) response(status string, output []any) map[string]any {
	if output == nil {
		output = []any{}
	}
	return map[string]any{
		"id": v.id, "object": "response", "created_at": time.Now().Unix(), "model": chatModel, "status": status, "output": output,
	}
}

func (v *responsesVoice) output(a answer) []any {
	var list []any
	if a.text != "" {
		list = append(list, map[string]any{
			"type": "message", "id": "msg_" + v.id, "role": "assistant", "status": "completed",
			"content": []map[string]any{{"type": "output_text", "text": a.text, "annotations": []any{}}},
		})
	}
	for _, c := range a.calls {
		list = append(list, map[string]any{
			"type": "function_call", "id": "fc_" + c.id, "call_id": c.id, "name": c.name, "arguments": c.arguments, "status": "completed",
		})
	}
	return list
}

func (v *responsesVoice) whole(a answer) any { return v.response("completed", v.output(a)) }

func (v *responsesVoice) begin() []any {
	return []any{map[string]any{"type": "response.created", "response": v.response("in_progress", nil)}}
}

func (v *responsesVoice) piece(text string) []any {
	return []any{map[string]any{
		"type": "response.output_text.delta", "item_id": "msg_" + v.id, "output_index": 0, "content_index": 0, "delta": text,
	}}
}

func (v *responsesVoice) end(a answer) []any {
	var events []any
	output := v.output(a)
	for i, item := range output {
		events = append(events, map[string]any{"type": "response.output_item.done", "output_index": i, "item": item})
	}
	return append(events, map[string]any{"type": "response.completed", "response": v.response("completed", output)})
}

func (v *responsesVoice) last() string { return "" }

// MARK: Long strings

// shortStrings cuts long strings in JSON while it is read, so a photo never fills the memory.
type shortStrings struct {
	from    *bufio.Reader
	limit   int
	inside  bool // in a string
	length  int  // of the string so far
	cut     bool // the rest of the string is dropped
	escape  int  // bytes left of an escape
	unicode bool // … that is four digits long
}

func (s *shortStrings) Read(out []byte) (n int, err error) {
	for n < len(out) && (n == 0 || s.from.Buffered() > 0) {
		b, err := s.from.ReadByte()
		if err != nil {
			return n, err
		}
		if s.keeps(b) {
			out[n] = b
			n++
		}
	}
	return n, nil
}

func (s *shortStrings) keeps(b byte) bool {
	if !s.inside {
		if b == '"' {
			s.inside, s.length, s.cut = true, 0, false
		}
		return true
	}
	if s.escape == 0 {
		if b == '"' {
			s.inside = false
			return true
		}
		s.cut = s.cut || s.length >= s.limit // never in the middle of an escape
	}
	switch {
	case s.escape == 0 && b == '\\':
		s.escape = 1
	case s.escape == 1 && b == 'u' && !s.unicode:
		s.escape, s.unicode = 4, true
	case s.escape > 0:
		s.escape--
		s.unicode = s.unicode && s.escape > 0
	}
	s.length++
	return !s.cut
}
