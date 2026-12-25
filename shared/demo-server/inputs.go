package main

import (
	"bytes"
	"errors"
	"fmt"
	"image"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"path"
	"runtime/debug"
	"slices"
	"strings"
	"sync"
	"time"
)

const (
	uploadsLimit = 24 << 20 // all uploads together
	uploadLife   = 2 * time.Hour
	mostUploads  = 40
)

// inputFile is a picture or video in the input folder: one of ours, or one somebody sent. Those stay in memory only,
// for two hours at most.
type inputFile struct {
	id, name, path string // the name can be changed, the path stays
	mime           string
	width, height  int
	at             time.Time
	stored, small  string // where the file is in the binary
	larger         string // what the upscaler makes of it
	data           []byte
}

func (f *inputFile) open() io.ReadSeeker {
	if f.stored != "" {
		return stored(f.stored)
	}
	return bytes.NewReader(f.data)
}

func (f *inputFile) size() int64 {
	n, _ := f.open().Seek(0, io.SeekEnd)
	return n
}

type inputs struct {
	mu      sync.Mutex
	samples []*inputFile
	uploads []*inputFile
	busy    chan struct{}
}

func newInputs() *inputs {
	in := &inputs{busy: make(chan struct{}, 1)}
	start := time.Date(2026, 12, 20, 10, 0, 0, 0, time.UTC)
	add := func(f inputFile) {
		f.path, f.at = f.name, start.Add(-time.Duration(len(in.samples))*time.Hour)
		f.id = fmt.Sprintf("demo-%02d", len(in.samples)+1)
		in.samples = append(in.samples, &f)
	}
	for _, name := range []string{
		"dunes", "koi", "cat", "kingfisher", "cabin-gold", "jellyfish.mp4", "horse", "vase", "forest", "library", "statue", "ramen", "jellyfish",
	} {
		if moving, ok := strings.CutSuffix(name, ".mp4"); ok {
			c := clips[moving]
			add(inputFile{name: name, mime: "video/mp4", width: c.width, height: c.height, stored: "video/" + name, small: "small/" + moving + ".jpg"})
			continue
		}
		p := pictureNamed(name)
		add(inputFile{name: name + ".jpg", mime: "image/jpeg", width: p.Width, height: p.Height, stored: "full/" + name + ".jpg", small: "small/" + name + ".jpg"})
	}
	add(inputFile{name: "stairs-256.jpg", mime: "image/jpeg", width: 256, height: 256, stored: "small/stairs-256.jpg", small: "small/stairs-256.jpg", larger: "full/stairs.jpg"})
	add(inputFile{name: "example.png", mime: "image/png", width: 384, height: 384, stored: "full/example.png", small: "full/example.png"})
	return in
}

// list returns every file, the newest first.
func (in *inputs) list() []*inputFile {
	in.mu.Lock()
	defer in.mu.Unlock()
	files := slices.Clone(in.uploads)
	slices.Reverse(files)
	return append(files, in.samples...)
}

func (in *inputs) named(name string) *inputFile {
	return in.find(func(f *inputFile) bool { return f.path == name })
}

func (in *inputs) find(fits func(*inputFile) bool) *inputFile {
	for _, f := range in.list() {
		if fits(f) {
			return f
		}
	}
	return nil
}

// pictures are the names a Load Image node can open.
func (in *inputs) pictures() []string {
	names := []string{}
	for _, f := range in.list() {
		if strings.HasPrefix(f.mime, "image/") {
			names = append(names, f.path)
		}
	}
	slices.Sort(names)
	return names
}

func (in *inputs) forget(now time.Time) {
	in.mu.Lock()
	before := len(in.uploads)
	in.uploads = slices.DeleteFunc(in.uploads, func(f *inputFile) bool { return now.Sub(f.at) > uploadLife })
	dropped := before != len(in.uploads)
	in.mu.Unlock()
	if dropped {
		debug.FreeOSMemory()
	}
}

func (in *inputs) remove(id string) {
	in.mu.Lock()
	defer in.mu.Unlock()
	in.uploads = slices.DeleteFunc(in.uploads, func(f *inputFile) bool { return f.id == id })
}

func (in *inputs) rename(id, name string) *inputFile {
	in.mu.Lock()
	defer in.mu.Unlock()
	for i, f := range in.uploads {
		if f.id == id {
			changed := *f // readers may still hold the old one
			changed.name = name
			in.uploads[i] = &changed
			return &changed
		}
	}
	return nil
}

var errTooLarge = errors.New("Files up to 12 MB can be sent to the demo server.")

// receive reads the file of a form into memory. The oldest uploads make room for it.
func (in *inputs) receive(r *http.Request) (*inputFile, error) {
	select {
	case in.busy <- struct{}{}: // one at a time
		defer func() { <-in.busy }()
	case <-r.Context().Done():
		return nil, r.Context().Err()
	}
	if r.ContentLength > uploadLimit+64<<10 {
		return nil, errTooLarge
	}
	form, err := r.MultipartReader()
	if err != nil {
		return nil, errors.New("A form with a file is needed.")
	}
	for {
		part, err := form.NextPart()
		if err != nil {
			return nil, errors.New("There is no file in this form.")
		}
		if part.FileName() == "" {
			continue // the other fields change nothing here
		}
		return in.take(part, r.ContentLength)
	}
}

func (in *inputs) take(part *multipart.Part, expected int64) (*inputFile, error) {
	var data bytes.Buffer
	if expected > 0 {
		data.Grow(int(min(expected, uploadLimit)) + bytes.MinRead)
	}
	n, err := data.ReadFrom(io.LimitReader(part, uploadLimit+1))
	var over *http.MaxBytesError
	if n > uploadLimit || errors.As(err, &over) {
		return nil, errTooLarge
	}
	if err != nil {
		return nil, errors.New("The file did not arrive completely.")
	}
	if n == 0 {
		return nil, errors.New("The file is empty.")
	}
	name := path.Base(strings.ReplaceAll(part.FileName(), "\\", "/"))
	ext := strings.ToLower(path.Ext(name))
	kind := mimeOf(ext)
	if kind == "" {
		kind = http.DetectContentType(data.Bytes())
	}
	if !strings.HasPrefix(kind, "image/") && !strings.HasPrefix(kind, "video/") && !strings.HasPrefix(kind, "audio/") {
		return nil, errors.New("Pictures, videos and sounds can be sent to the demo server.")
	}
	id := newID()
	stem := plainName(strings.TrimSuffix(name, path.Ext(name)))
	if stem == "" {
		stem = "upload"
	}
	// The number keeps two files of one name apart.
	name = fmt.Sprintf("%s-%s%s", stem, id[:6], ext)
	file := &inputFile{id: id, name: name, path: name, mime: kind, at: time.Now(), data: data.Bytes()}
	if size, _, err := image.DecodeConfig(bytes.NewReader(file.data)); err == nil {
		file.width, file.height = size.Width, size.Height
	}

	in.mu.Lock()
	defer in.mu.Unlock()
	total := len(file.data)
	for _, f := range in.uploads {
		total += len(f.data)
	}
	for len(in.uploads) > 0 && (total > uploadsLimit || len(in.uploads) >= mostUploads) {
		total -= len(in.uploads[0].data)
		in.uploads = in.uploads[1:]
	}
	in.uploads = append(slices.Clone(in.uploads), file)
	return file, nil
}

func mimeOf(ext string) string {
	switch ext {
	case ".heic":
		return "image/heic"
	case ".heif":
		return "image/heif"
	case ".mov":
		return "video/quicktime"
	case ".m4v", ".mp4":
		return "video/mp4"
	case ".webp":
		return "image/webp"
	}
	kind, _, _ := strings.Cut(mime.TypeByExtension(ext), ";")
	return kind
}

// asset describes a file the way /api/assets does.
func (f *inputFile) asset() map[string]any {
	at := f.at.UTC().Format(time.RFC3339)
	about := map[string]any{}
	if f.width > 0 {
		about["width"], about["height"] = f.width, f.height
	}
	if strings.HasPrefix(f.mime, "video/") && f.stored != "" {
		about["duration"] = clipSeconds
	}
	address := "/api/assets/" + f.id + "/content"
	return map[string]any{
		"id": f.id, "name": f.name, "display_name": f.name, "loader_path": f.path, "mime_type": f.mime, "size": f.size(),
		"tags": []string{"input"}, "created_at": at, "updated_at": at, "preview_url": address + "?preview=1", "content_url": address,
		"metadata": about, "is_immutable": f.stored != "",
	}
}
