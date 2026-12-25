package main

import "encoding/json"

// The models this server pretends to have. Nothing of them is here but the names.
var models = map[string][]string{
	"checkpoints":      {"flux1-dev-fp8.safetensors", "qwen_image_fp8.safetensors", "sd_xl_base_1.0.safetensors"},
	"loras":            {"film_grain.safetensors", "soft_focus.safetensors", "studio_light.safetensors"},
	"vae":              {"ae.safetensors", "sdxl_vae.safetensors", "wan_2.1_vae.safetensors"},
	"diffusion_models": {"wan2.2_i2v_14B_fp8_scaled.safetensors", "wan2.2_ti2v_5B_fp16.safetensors"},
	"text_encoders":    {"clip_l.safetensors", "t5xxl_fp8.safetensors", "umt5_xxl_fp8_scaled.safetensors"},
	"upscale_models":   {"4x-UltraSharp.pth", "RealESRGAN_x4plus.pth"},
	"controlnet":       {},
	"clip_vision":      {},
	"embeddings":       {},
}

var modelFolders = []string{
	"checkpoints", "loras", "vae", "diffusion_models", "text_encoders", "upscale_models", "controlnet", "clip_vision", "embeddings",
}

// Older names of the same folders.
var folderAlias = map[string]string{"clip": "text_encoders", "unet": "diffusion_models"}

// modelPictures is what the app shows next to a model.
var modelPictures = map[string]string{
	"flux1-dev-fp8.safetensors":             "street-1",
	"qwen_image_fp8.safetensors":            "ramen",
	"sd_xl_base_1.0.safetensors":            "portrait-1",
	"film_grain.safetensors":                "cabin-gold",
	"soft_focus.safetensors":                "tulip",
	"studio_light.safetensors":              "vase",
	"wan2.2_i2v_14B_fp8_scaled.safetensors": "dunes",
	"wan2.2_ti2v_5B_fp16.safetensors":       "jellyfish",
}

type input struct {
	name     string
	kind     string // INT, FLOAT, STRING, a list of choices (COMBO), or the kind of data of a connection
	options  []string
	initial  any
	low      float64
	high     float64
	step     float64
	optional bool
	lines    bool // a text of more than one line
	files    bool // one of the pictures in the input folder
}

type class struct {
	title    string
	category string
	gives    []string
	inputs   []input
	saves    bool // an output node
	samples  bool
	moves    bool // it saves a video
}

func data(name, kind string) input { return input{name: name, kind: kind} }
func maybe(in input) input         { in.optional = true; return in }
func choice(name string, options []string, initial string) input {
	return input{name: name, kind: "COMBO", options: options, initial: initial}
}
func number(name, kind string, initial, low, high, step float64) input {
	return input{name: name, kind: kind, initial: initial, low: low, high: high, step: step}
}
func text(name, initial string, lines bool) input {
	return input{name: name, kind: "STRING", initial: initial, lines: lines}
}

var (
	samplers = []string{
		"euler", "euler_ancestral", "heun", "dpmpp_2m", "dpmpp_2m_sde", "dpmpp_3m_sde", "dpmpp_sde", "ddim", "uni_pc", "uni_pc_bh2",
	}
	schedulers = []string{"simple", "sgm_uniform", "karras", "exponential", "ddim_uniform", "beta", "normal", "linear_quadratic", "kl_optimal"}
	scalers    = []string{"nearest-exact", "bilinear", "area", "bicubic", "lanczos"}
	size       = func(name string, initial float64) input { return number(name, "INT", initial, 16, 16384, 8) }
	batch      = number("batch_size", "INT", 1, 1, 4096, 1)
	seedLimit  = float64(1<<63) * 2 // as a float; /object_info says 2⁶⁴ − 1
)

var classes = map[string]class{
	"CheckpointLoaderSimple": {
		title: "Load Checkpoint", category: "loaders", gives: []string{"MODEL", "CLIP", "VAE"},
		inputs: []input{choice("ckpt_name", models["checkpoints"], "")},
	},
	"UNETLoader": {
		title: "Load Diffusion Model", category: "advanced/loaders", gives: []string{"MODEL"},
		inputs: []input{
			choice("unet_name", models["diffusion_models"], ""),
			choice("weight_dtype", []string{"default", "fp8_e4m3fn", "fp8_e4m3fn_fast", "fp8_e5m2"}, "default"),
		},
	},
	"CLIPLoader": {
		title: "Load CLIP", category: "advanced/loaders", gives: []string{"CLIP"},
		inputs: []input{
			choice("clip_name", models["text_encoders"], ""),
			choice("type", []string{"stable_diffusion", "sd3", "flux", "qwen_image", "wan"}, "stable_diffusion"),
			maybe(choice("device", []string{"default", "cpu"}, "default")),
		},
	},
	"VAELoader": {
		title: "Load VAE", category: "loaders", gives: []string{"VAE"},
		inputs: []input{choice("vae_name", models["vae"], "")},
	},
	"LoraLoader": {
		title: "Load LoRA", category: "loaders", gives: []string{"MODEL", "CLIP"},
		inputs: []input{
			data("model", "MODEL"), data("clip", "CLIP"), choice("lora_name", models["loras"], ""),
			number("strength_model", "FLOAT", 1, -100, 100, 0.01), number("strength_clip", "FLOAT", 1, -100, 100, 0.01),
		},
	},
	"LoraLoaderModelOnly": {
		title: "LoraLoaderModelOnly", category: "loaders", gives: []string{"MODEL"},
		inputs: []input{data("model", "MODEL"), choice("lora_name", models["loras"], ""), number("strength_model", "FLOAT", 1, -100, 100, 0.01)},
	},
	"UpscaleModelLoader": {
		title: "Load Upscale Model", category: "loaders", gives: []string{"UPSCALE_MODEL"},
		inputs: []input{choice("model_name", models["upscale_models"], "")},
	},
	"CLIPTextEncode": {
		title: "CLIP Text Encode (Prompt)", category: "conditioning", gives: []string{"CONDITIONING"},
		inputs: []input{text("text", "", true), data("clip", "CLIP")},
	},
	"FluxGuidance": {
		title: "FluxGuidance", category: "advanced/conditioning/flux", gives: []string{"CONDITIONING"},
		inputs: []input{data("conditioning", "CONDITIONING"), number("guidance", "FLOAT", 3.5, 0, 100, 0.1)},
	},
	"EmptyLatentImage": {
		title: "Empty Latent Image", category: "latent", gives: []string{"LATENT"},
		inputs: []input{size("width", 512), size("height", 512), batch},
	},
	"EmptySD3LatentImage": {
		title: "EmptySD3LatentImage", category: "latent/sd3", gives: []string{"LATENT"},
		inputs: []input{size("width", 1024), size("height", 1024), batch},
	},
	"ModelSamplingSD3": {
		title: "ModelSamplingSD3", category: "advanced/model", gives: []string{"MODEL"},
		inputs: []input{data("model", "MODEL"), number("shift", "FLOAT", 3, 0, 100, 0.01)},
	},
	"KSampler": {
		title: "KSampler", category: "sampling", gives: []string{"LATENT"}, samples: true,
		inputs: []input{
			data("model", "MODEL"), number("seed", "INT", 0, 0, seedLimit, 1), number("steps", "INT", 20, 1, 10000, 1),
			number("cfg", "FLOAT", 8, 0, 100, 0.1), choice("sampler_name", samplers, ""), choice("scheduler", schedulers, ""),
			data("positive", "CONDITIONING"), data("negative", "CONDITIONING"), data("latent_image", "LATENT"),
			number("denoise", "FLOAT", 1, 0, 1, 0.01),
		},
	},
	"VAEDecode": {
		title: "VAE Decode", category: "latent", gives: []string{"IMAGE"},
		inputs: []input{data("samples", "LATENT"), data("vae", "VAE")},
	},
	"VAEEncode": {
		title: "VAE Encode", category: "latent", gives: []string{"LATENT"},
		inputs: []input{data("pixels", "IMAGE"), data("vae", "VAE")},
	},
	"LoadImage": {
		title: "Load Image", category: "image", gives: []string{"IMAGE", "MASK"},
		inputs: []input{{name: "image", kind: "COMBO", files: true}},
	},
	"ImageUpscaleWithModel": {
		title: "Upscale Image (using Model)", category: "image/upscaling", gives: []string{"IMAGE"},
		inputs: []input{data("upscale_model", "UPSCALE_MODEL"), data("image", "IMAGE")},
	},
	"ImageScaleBy": {
		title: "Upscale Image By", category: "image/upscaling", gives: []string{"IMAGE"},
		inputs: []input{data("image", "IMAGE"), choice("upscale_method", scalers, ""), number("scale_by", "FLOAT", 1, 0.01, 8, 0.01)},
	},
	"WanImageToVideo": {
		title: "WanImageToVideo", category: "conditioning/video_models", gives: []string{"CONDITIONING", "CONDITIONING", "LATENT"},
		inputs: []input{
			data("positive", "CONDITIONING"), data("negative", "CONDITIONING"), data("vae", "VAE"),
			number("width", "INT", 832, 16, 16384, 16), number("height", "INT", 480, 16, 16384, 16),
			number("length", "INT", 81, 1, 16384, 4), batch, maybe(data("start_image", "IMAGE")),
		},
	},
	"CreateVideo": {
		title: "Create Video", category: "image/video", gives: []string{"VIDEO"},
		inputs: []input{data("images", "IMAGE"), number("fps", "FLOAT", 30, 1, 120, 1), maybe(data("audio", "AUDIO"))},
	},
	"SaveVideo": {
		title: "Save Video", category: "image/video", saves: true, moves: true,
		inputs: []input{
			data("video", "VIDEO"), text("filename_prefix", "video/ComfyUI", false),
			choice("format", []string{"auto", "mp4"}, "auto"), choice("codec", []string{"auto", "h264"}, "auto"),
		},
	},
	"SaveImage": {
		title: "Save Image", category: "image", saves: true,
		inputs: []input{data("images", "IMAGE"), text("filename_prefix", "ComfyUI", false)},
	},
	"PreviewImage": {
		title: "Preview Image", category: "image", saves: true,
		inputs: []input{data("images", "IMAGE")},
	},
}

// objectInfo describes a class the way /object_info does. `files` are the pictures in the input folder.
func objectInfo(name string, files []string) map[string]any {
	c := classes[name]
	required, optional := map[string]any{}, map[string]any{}
	order := map[string][]string{"required": {}, "optional": {}}
	for _, in := range c.inputs {
		about := map[string]any{}
		if in.initial != nil && in.initial != "" {
			about["default"] = in.initial
		}
		var spec []any
		switch {
		case in.files:
			about["image_upload"] = true
			spec = []any{files, about}
		case in.options != nil:
			spec = []any{in.options, about}
		case in.kind == "INT" || in.kind == "FLOAT":
			about["min"], about["max"], about["step"] = in.low, in.high, in.step
			if in.name == "seed" {
				about["max"], about["control_after_generate"] = json.Number("18446744073709551615"), true
			}
			spec = []any{in.kind, about}
		case in.kind == "STRING":
			about["default"], about["multiline"] = in.initial, in.lines
			spec = []any{in.kind, about}
		default:
			spec = []any{in.kind}
		}
		if in.optional {
			optional[in.name] = spec
			order["optional"] = append(order["optional"], in.name)
		} else {
			required[in.name] = spec
			order["required"] = append(order["required"], in.name)
		}
	}
	lists := make([]bool, len(c.gives))
	gives := append([]string{}, c.gives...)
	return map[string]any{
		"input": map[string]any{"required": required, "optional": optional}, "input_order": order,
		"output": gives, "output_is_list": lists, "output_name": gives,
		"name": name, "display_name": c.title, "description": "", "python_module": "nodes", "category": c.category,
		"output_node": c.saves,
	}
}
