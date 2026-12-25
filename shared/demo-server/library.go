package main

import (
	"embed"
	"encoding/json"
	"io"
	"strings"
	"unicode"
)

//go:embed content
var content embed.FS

// picture is one result this server has. Its words are what a prompt can ask for it with; pictures of one set show
// the same subject.
type picture struct {
	Name   string   `json:"name"`
	Set    string   `json:"set"`
	Width  int      `json:"width"`
	Height int      `json:"height"`
	Words  []string `json:"words"`
}

var library = func() []picture {
	raw, err := content.ReadFile("content/library.json")
	if err != nil {
		panic(err)
	}
	var list []picture
	if err := json.Unmarshal(raw, &list); err != nil {
		panic(err)
	}
	return list
}()

// clips are the pictures that also move.
var clips = map[string]clip{
	"dunes":     {1280, 720},
	"koi":       {720, 720},
	"jellyfish": {720, 1080},
}

type clip struct{ width, height int }

const clipSeconds, clipRate = 4.0, 30.0

// Without a word it knows, a prompt gets one of these.
var anything = []string{"forest", "koi", "ridges", "library", "bubbles", "horse", "astronaut"}

func pictureNamed(name string) *picture {
	for i := range library {
		if library[i].Name == name {
			return &library[i]
		}
	}
	return nil
}

// stored opens a file of the binary. Reading it copies nothing.
func stored(path string) io.ReadSeeker {
	file, err := content.Open("content/" + path)
	if err != nil {
		return nil
	}
	return file.(io.ReadSeeker)
}

// matching returns the pictures that fit a prompt equally well. They are all of one set.
func matching(prompt string) []*picture {
	best, most := fitting(prompt)
	if best == nil {
		var all []*picture
		for _, name := range anything {
			all = append(all, pictureNamed(name))
		}
		return all
	}
	asked := wordsOf(prompt)
	list := []*picture{best}
	for i := range library {
		if p := &library[i]; p != best && p.Set == best.Set && p.hits(asked) == most {
			list = append(list, p)
		}
	}
	return list
}

// fitting returns the picture that has the most words of a prompt, and how many. Without any it returns nil.
func fitting(prompt string) (best *picture, most int) {
	asked := wordsOf(prompt)
	for i := range library {
		if hits := library[i].hits(asked); hits > most {
			best, most = &library[i], hits
		}
	}
	return best, most
}

func (p *picture) hits(asked map[string]bool) (n int) {
	for _, word := range p.Words {
		if asked[word] || asked[strings.TrimSuffix(word, "s")] {
			n++
		}
	}
	return n
}

// wordsOf returns the words of a text in small letters, each also without an s at its end.
func wordsOf(text string) map[string]bool {
	words := map[string]bool{}
	for _, word := range strings.FieldsFunc(strings.ToLower(text), func(r rune) bool { return !unicode.IsLetter(r) }) {
		words[word] = true
		words[strings.TrimSuffix(word, "s")] = true
	}
	return words
}
