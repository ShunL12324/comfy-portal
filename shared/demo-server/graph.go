package main

import (
	"encoding/json"
	"fmt"
	"slices"
	"strconv"
	"strings"
)

// node is one step of a workflow in ComfyUI's API format.
type node struct {
	Class  string         `json:"class_type"`
	Inputs map[string]any `json:"inputs"`
	Meta   struct {
		Title string `json:"title"`
	} `json:"_meta"`
}

type graph map[string]*node

// link reads ["4", 0]: the node an input is connected to.
func link(value any) (string, bool) {
	pair, ok := value.([]any)
	if !ok || len(pair) != 2 {
		return "", false
	}
	id, ok := pair[0].(string)
	if number, isNumber := pair[0].(json.Number); isNumber {
		return number.String(), true
	}
	return id, ok
}

func whole(value any) (int, bool) {
	number, ok := value.(json.Number)
	if !ok {
		return 0, false
	}
	f, err := number.Float64()
	return int(f), err == nil
}

// refusal is why a prompt was turned down, in ComfyUI's own form.
type refusal struct {
	Error struct {
		Type    string         `json:"type"`
		Message string         `json:"message"`
		Details string         `json:"details"`
		Extra   map[string]any `json:"extra_info"`
	} `json:"error"`
	Nodes map[string]*nodeRefusal `json:"node_errors"`
}

type nodeRefusal struct {
	Errors    []inputRefusal `json:"errors"`
	Dependent []string       `json:"dependent_outputs"`
	Class     string         `json:"class_type"`
}

type inputRefusal struct {
	Type    string         `json:"type"`
	Message string         `json:"message"`
	Details string         `json:"details"`
	Extra   map[string]any `json:"extra_info"`
}

func refused(kind, message string, extra map[string]any) *refusal {
	r := &refusal{Nodes: map[string]*nodeRefusal{}}
	if extra == nil {
		extra = map[string]any{}
	}
	r.Error.Type, r.Error.Message, r.Error.Extra = kind, message, extra
	return r
}

// plan is a graph that can run: its nodes in order, each after the ones it waits for, and the ones that save.
type plan struct {
	graph   graph
	order   []string
	outputs []string
}

// check does what ComfyUI does with a new prompt. `files` are the names in the input folder.
func check(g graph, files []string) (*plan, *refusal) {
	ids := make([]string, 0, len(g))
	for id := range g {
		ids = append(ids, id)
	}
	slices.SortFunc(ids, byNumber)
	p := &plan{graph: g}
	for _, id := range ids {
		n := g[id]
		if n == nil || n.Class == "" {
			return nil, refused("missing_node_type", "A node has no type.", map[string]any{"node_id": id})
		}
		class, known := classes[n.Class]
		if !known {
			return nil, refused("missing_node_type", fmt.Sprintf("Node '%s' is not installed on this demo server.", n.Class),
				map[string]any{"node_id": id, "class_type": n.Class, "node_title": n.Meta.Title})
		}
		if class.saves {
			p.outputs = append(p.outputs, id)
		}
	}
	if len(p.outputs) == 0 {
		return nil, refused("prompt_no_outputs", "Prompt has no outputs", nil)
	}

	const entered, left = 1, 2
	state := map[string]int{}
	faults := map[string]*nodeRefusal{}
	loop := false
	var visit func(id string)
	visit = func(id string) {
		if state[id] != 0 {
			loop = loop || state[id] == entered
			return
		}
		state[id] = entered
		if errors := g.faults(id, files); len(errors) > 0 {
			faults[id] = &nodeRefusal{Errors: errors, Dependent: p.outputs, Class: g[id].Class}
		}
		for _, key := range sortedKeys(g[id].Inputs) {
			if from, ok := link(g[id].Inputs[key]); ok && g[from] != nil {
				visit(from)
			}
		}
		state[id] = left
		p.order = append(p.order, id)
	}
	for _, id := range p.outputs {
		visit(id)
	}
	if loop {
		return nil, refused("invalid_prompt", "The workflow runs in a circle.", nil)
	}
	if len(faults) > 0 {
		r := refused("prompt_outputs_failed_validation", "Prompt outputs failed validation", nil)
		r.Nodes = faults
		return nil, r
	}
	return p, nil
}

// faults checks the inputs of one node against what its class accepts.
func (g graph) faults(id string, files []string) []inputRefusal {
	var found []inputRefusal
	n := g[id]
	class := classes[n.Class]
	for _, in := range class.inputs {
		value, given := n.Inputs[in.name]
		say := func(kind, message, details string) {
			found = append(found, inputRefusal{kind, message, details, map[string]any{"input_name": in.name, "received_value": value}})
		}
		if !given {
			if !in.optional {
				say("required_input_missing", "Required input is missing", in.name)
			}
			continue
		}
		if from, ok := link(value); ok {
			if g[from] == nil {
				say("bad_linked_input", "The connected node is missing", in.name)
			}
			continue
		}
		options := in.options
		if in.files {
			name, _ := value.(string)
			if !slices.Contains(files, name) {
				say("custom_validation_failed", "Custom validation failed for node", fmt.Sprintf("%s - Invalid image file: %s", in.name, name))
			}
			continue
		}
		if len(options) > 0 {
			if name, ok := value.(string); !ok || !slices.Contains(options, name) {
				say("value_not_in_list", "Value not in list", fmt.Sprintf("%s: '%v' not in %v", in.name, value, options))
			}
			continue
		}
		if in.kind == "INT" || in.kind == "FLOAT" {
			number, ok := value.(json.Number)
			f, err := number.Float64()
			switch {
			case !ok || err != nil:
				say("invalid_input_type", "Failed to convert an input value to a number", in.name)
			case f < in.low:
				say("value_smaller_than_min", fmt.Sprintf("Value %v smaller than min of %v", number, in.low), in.name)
			case f > in.high:
				say("value_bigger_than_max", fmt.Sprintf("Value %v bigger than max of %v", number, in.high), in.name)
			}
		}
	}
	return found
}

// wish is what the branch of one output asks for.
type wish struct {
	prompt        string
	seed          string
	steps         int
	width, height int
	count         int
	input         string  // a file in the input folder
	grow          float64 // what the upscalers make of it, 1 without any
	sampled       bool
	moves         bool
}

func (g graph) wish(output string) wish {
	w := wish{count: 1, grow: 1, moves: classes[g[output].Class].moves}
	seen := map[string]bool{}
	var walk func(id string)
	walk = func(id string) {
		n := g[id]
		if n == nil || seen[id] {
			return
		}
		seen[id] = true
		if classes[n.Class].samples && !w.sampled {
			w.sampled = true
			w.steps, _ = whole(n.Inputs["steps"])
			for _, key := range []string{"seed", "noise_seed"} {
				if number, ok := n.Inputs[key].(json.Number); ok {
					w.seed = number.String()
				}
			}
			w.prompt = g.words(n.Inputs["positive"], 0)
		}
		switch n.Class {
		case "EmptyLatentImage", "EmptySD3LatentImage":
			w.width, _ = whole(n.Inputs["width"])
			w.height, _ = whole(n.Inputs["height"])
			if count, ok := whole(n.Inputs["batch_size"]); ok {
				w.count = min(4, max(1, count))
			}
		case "WanImageToVideo":
			w.moves = true
		case "LoadImage":
			w.input, _ = n.Inputs["image"].(string)
		case "ImageUpscaleWithModel":
			w.grow *= 4
		case "ImageScaleBy":
			if by, ok := n.Inputs["scale_by"].(json.Number); ok {
				f, _ := by.Float64()
				w.grow *= f
			}
		}
		for _, key := range sortedKeys(n.Inputs) {
			if from, ok := link(n.Inputs[key]); ok {
				walk(from)
			}
		}
	}
	walk(output)
	return w
}

// words follows a conditioning back to the text it was made from.
func (g graph) words(value any, depth int) string {
	id, ok := link(value)
	if !ok || g[id] == nil || depth > 12 {
		return ""
	}
	n := g[id]
	if text, ok := n.Inputs["text"].(string); ok {
		return text
	}
	for _, key := range []string{"conditioning", "positive"} {
		if text := g.words(n.Inputs[key], depth+1); text != "" {
			return text
		}
	}
	return ""
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	slices.Sort(keys)
	return keys
}

func byNumber(a, b string) int {
	x, errX := strconv.Atoi(a)
	y, errY := strconv.Atoi(b)
	if errX == nil && errY == nil {
		return x - y
	}
	return strings.Compare(a, b)
}
