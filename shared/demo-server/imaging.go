package main

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"io"
	"math"
	"math/rand/v2"
)

// Pictures are drawn one at a time: a large one takes more memory than all the rest of the server.
var easel = make(chan struct{}, 1)

const (
	longest     = 1536       // the longest side of a result
	mostPixels  = 25_000_000 // the largest picture that is opened, one from a phone
	previewSide = 448
)

func decoded(file io.ReadSeeker) (image.Image, error) {
	size, _, err := image.DecodeConfig(file)
	if err != nil {
		return nil, err
	}
	if size.Width < 1 || size.Height < 1 || size.Width*size.Height > mostPixels {
		return nil, errors.New("the picture is too large")
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return nil, err
	}
	picture, _, err := image.Decode(file)
	return picture, err
}

func jpegOf(picture image.Image, quality int) []byte {
	var out bytes.Buffer
	_ = jpeg.Encode(&out, picture, &jpeg.Options{Quality: quality})
	return out.Bytes()
}

// within keeps the shape and brings the longest side down to `side`.
func within(w, h, side int) (int, int) {
	if k := float64(side) / float64(max(w, h)); k < 1 {
		return max(1, int(math.Round(float64(w)*k))), max(1, int(math.Round(float64(h)*k)))
	}
	return w, h
}

// scaled is the size of a result that is `by` times as large, as far as this server draws one.
func scaled(w, h int, by float64) (int, int) {
	by = min(by, float64(longest)/float64(max(w, h)))
	return max(16, int(math.Round(float64(w)*by))), max(16, int(math.Round(float64(h)*by)))
}

// filled scales a picture until it covers w × h and cuts off what stands over, the same on both sides.
func filled(from image.Image, w, h int) *image.RGBA {
	bounds := from.Bounds()
	k := math.Min(float64(bounds.Dx())/float64(w), float64(bounds.Dy())/float64(h)) // source pixels for one of ours
	left := float64(bounds.Min.X) + (float64(bounds.Dx())-k*float64(w))/2
	top := float64(bounds.Min.Y) + (float64(bounds.Dy())-k*float64(h))/2
	at := func(x, y int) (int, int, int) {
		c := color.RGBAModel.Convert(from.At(x, y)).(color.RGBA)
		return int(c.R), int(c.G), int(c.B)
	}
	if photo, ok := from.(*image.YCbCr); ok {
		at = func(x, y int) (int, int, int) {
			c := photo.YCbCrAt(x, y)
			r, g, b := color.YCbCrToRGB(c.Y, c.Cb, c.Cr)
			return int(r), int(g), int(b)
		}
	}
	// Smaller: the average of a few points. Larger: between the four around it.
	points := max(1, min(4, int(math.Round(k))))
	out := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := range h {
		for x := range w {
			var r, g, b float64
			for j := range points {
				for i := range points {
					sx := left + (float64(x)+(float64(i)+0.5)/float64(points))*k - 0.5
					sy := top + (float64(y)+(float64(j)+0.5)/float64(points))*k - 0.5
					x0, y0 := math.Floor(sx), math.Floor(sy)
					fx, fy := sx-x0, sy-y0
					for _, corner := range [4][3]float64{{0, 0, (1 - fx) * (1 - fy)}, {1, 0, fx * (1 - fy)}, {0, 1, (1 - fx) * fy}, {1, 1, fx * fy}} {
						if corner[2] == 0 {
							continue
						}
						cr, cg, cb := at(
							min(max(int(x0+corner[0]), bounds.Min.X), bounds.Max.X-1),
							min(max(int(y0+corner[1]), bounds.Min.Y), bounds.Max.Y-1),
						)
						r, g, b = r+float64(cr)*corner[2], g+float64(cg)*corner[2], b+float64(cb)*corner[2]
					}
				}
			}
			n, o := float64(points*points), out.PixOffset(x, y)
			out.Pix[o], out.Pix[o+1], out.Pix[o+2], out.Pix[o+3] = uint8(r/n+0.5), uint8(g/n+0.5), uint8(b/n+0.5), 255
		}
	}
	return out
}

// graded is the "image to image" of this server: warmer light, deeper shadows and film grain over the same picture.
func graded(picture *image.RGBA) *image.RGBA {
	grain := rand.New(rand.NewPCG(7, 11))
	w, h := picture.Rect.Dx(), picture.Rect.Dy()
	for y := range h {
		for x := range w {
			o := picture.PixOffset(x, y)
			dx, dy := float64(x)/float64(w)*2-1, float64(y)/float64(h)*2-1
			edge := 1 - 0.16*(dx*dx+dy*dy)
			noise := grain.NormFloat64() * 5
			for i, warmth := range [3]float64{1.09, 1.0, 0.84} {
				v := float64(picture.Pix[o+i]) / 255 * warmth
				v = min(1, v)
				v = v*0.45 + v*v*(3-2*v)*0.55
				picture.Pix[o+i] = uint8(min(255, max(0, v*edge*255+noise)))
			}
		}
	}
	return picture
}

// latent draws what a sampler shows on its way: grain first, then large shapes, then the picture.
type latent struct {
	target *image.RGBA
	grain  *image.RGBA // an eighth of the size, as latents are
}

func newLatent(from image.Image, w, h int) *latent {
	w, h = within(w, h, previewSide)
	noise := rand.New(rand.NewPCG(3, 5))
	small := image.NewRGBA(image.Rect(0, 0, max(8, w/8), max(8, h/8)))
	patches := image.NewRGBA(image.Rect(0, 0, max(4, w/24), max(4, h/24)))
	fill := func(im *image.RGBA, middle, spread float64) {
		for i := range im.Pix {
			im.Pix[i] = uint8(min(255, max(0, (middle+noise.NormFloat64()*spread)*255)))
			if i%4 == 3 {
				im.Pix[i] = 255
			}
		}
	}
	fill(small, 0.42, 0.24)
	fill(patches, 0.45, 0.2)
	soft := filled(patches, small.Rect.Dx(), small.Rect.Dy())
	for i := 0; i < len(small.Pix); i += 4 {
		grey := (int(small.Pix[i]) + int(small.Pix[i+1]) + int(small.Pix[i+2])) / 3
		for c := range 3 {
			fine := (int(small.Pix[i+c])*45 + grey*55) / 100
			small.Pix[i+c] = uint8((fine*60 + int(soft.Pix[i+c])*40) / 100)
		}
	}
	return &latent{target: filled(from, w, h), grain: small}
}

// frame is the picture after `done` of the way, from 0 to 1. The grain moves with every step.
func (l *latent) frame(done float64, step int) []byte {
	w, h := l.target.Rect.Dx(), l.target.Rect.Dy()
	shown := image.NewRGBA(l.target.Rect)
	copy(shown.Pix, l.target.Pix)
	if radius := int(34 * math.Pow(1-done, 1.6) * float64(max(w, h)) / 640); radius > 0 {
		blur(shown, radius)
	}
	keep := int(256 * min(1, 0.06+0.94*math.Pow(done, 1.15)))
	if keep < 256 {
		gw, gh := l.grain.Rect.Dx(), l.grain.Rect.Dy()
		moved := image.NewRGBA(l.grain.Rect)
		for y := range gh {
			from := (y + step*3) % gh
			copy(moved.Pix[y*moved.Stride:(y+1)*moved.Stride], l.grain.Pix[from*l.grain.Stride:])
		}
		// Whole numbers only: this runs for every step.
		for y := range h {
			gy := (2*y + 1) * gh * 128 / h
			y0, fy := max(0, gy-128)>>8, max(0, gy-128)&255
			row0, row1 := y0*moved.Stride, min(gh-1, y0+1)*moved.Stride
			for x := range w {
				gx := (2*x + 1) * gw * 128 / w
				x0, fx := max(0, gx-128)>>8, max(0, gx-128)&255
				a, b := x0*4, min(gw-1, x0+1)*4
				o := shown.PixOffset(x, y)
				for c := range 3 {
					upper := int(moved.Pix[row0+a+c])*(256-fx) + int(moved.Pix[row0+b+c])*fx
					lower := int(moved.Pix[row1+a+c])*(256-fx) + int(moved.Pix[row1+b+c])*fx
					grain := (upper*(256-fy) + lower*fy) >> 16
					shown.Pix[o+c] = uint8((int(shown.Pix[o+c])*keep + grain*(256-keep)) >> 8)
				}
			}
		}
	}
	return jpegOf(shown, 72)
}

// blur takes the average of the neighbours twice in each direction, which is close to a soft lens.
func blur(im *image.RGBA, radius int) {
	w, h := im.Rect.Dx(), im.Rect.Dy()
	line := make([]uint8, max(w, h)*4)
	pass := func(start, step, count int) {
		r := min(radius, count-1)
		for i := range count {
			copy(line[i*4:i*4+4], im.Pix[start+i*step:])
		}
		for c := range 3 {
			at := func(i int) int { return int(line[min(count-1, max(0, i))*4+c]) }
			sum := 0
			for i := -r; i <= r; i++ {
				sum += at(i)
			}
			for i := range count {
				im.Pix[start+i*step+c] = uint8(sum / (2*r + 1))
				sum += at(i+r+1) - at(i-r)
			}
		}
	}
	for range 2 {
		for y := range h {
			pass(y*im.Stride, 4, w)
		}
		for x := range w {
			pass(x*4, im.Stride, h)
		}
	}
}
