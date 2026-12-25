// Fake ComfyUI data for the screen audit: two workflows (one with a nested subgraph) and object_info for their classes.
// Nothing here is real user data.
const L = (id, slot = 0) => [id, slot];
export const workflow = {
  '3': { class_type: 'KSampler', _meta: { title: 'KSampler' }, inputs: { seed: 482910331, control_after_generate: 'randomize', steps: 28, cfg: 6.5, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1, model: L('17'), positive: L('6'), negative: L('7'), latent_image: L('5') } },
  '4': { class_type: 'CheckpointLoaderSimple', _meta: { title: 'Load Checkpoint' }, inputs: { ckpt_name: 'sdxl/juggernautXL_v9.safetensors' } },
  '5': { class_type: 'EmptyLatentImage', _meta: { title: 'Empty Latent Image' }, inputs: { width: 896, height: 1152, batch_size: 1 } },
  '6': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'a lighthouse on a basalt cliff at dusk, volumetric fog, warm window light, 35mm film grain, highly detailed', clip: L('18') } },
  '7': { class_type: 'CLIPTextEncode', _meta: { title: 'Negative Prompt' }, inputs: { text: 'blurry, lowres, watermark, text, oversaturated', clip: L('18') } },
  '8': { class_type: 'VAEDecode', _meta: { title: 'VAE Decode' }, inputs: { samples: L('3'), vae: L('4', 2) } },
  '9': { class_type: 'SaveImage', _meta: { title: 'Save Image' }, inputs: { filename_prefix: 'portal/lighthouse', images: L('12:4') } },
  '10': { class_type: 'LoraLoader', _meta: { title: 'Load LoRA' }, inputs: { lora_name: 'film_grain_xl.safetensors', strength_model: 0.8, strength_clip: 0.8, model: L('4'), clip: L('4', 1) } },
  '11': { class_type: 'LoadImage', _meta: { title: 'Reference Image' }, inputs: { image: 'reference_cliff.png' } },
  '12:1': { class_type: 'UpscaleModelLoader', _meta: { title: 'Load Upscale Model' }, inputs: { model_name: '4x-UltraSharp.pth' } },
  '12:2': { class_type: 'ImageUpscaleWithModel', _meta: { title: 'Upscale Image (using Model)' }, inputs: { upscale_model: L('12:1'), image: L('8') } },
  '12:3': { class_type: 'ImageScaleBy', _meta: { title: 'Downscale' }, inputs: { upscale_method: 'lanczos', scale_by: 0.5, image: L('12:2') } },
  '12:4': { class_type: 'ImageSharpen', _meta: { title: 'Sharpen' }, inputs: { sharpen_radius: 1, sigma: 0.6, alpha: 0.4, image: L('12:3') } },
  '12:5:1': { class_type: 'ImageBlur', _meta: { title: 'Soft Glow Blur' }, inputs: { blur_radius: 6, sigma: 2.0, image: L('12:3') } },
  '12:5:2': { class_type: 'ImageBlend', _meta: { title: 'Glow Blend' }, inputs: { blend_factor: 0.2, blend_mode: 'screen', image1: L('12:3'), image2: L('12:5:1') } },
  '16': { class_type: 'PreviewImage', _meta: { title: 'Preview (pre-upscale)' }, inputs: { images: L('8') } },
  '17': { class_type: 'FreeU_V2', _meta: { title: 'FreeU V2' }, inputs: { b1: 1.3, b2: 1.4, s1: 0.9, s2: 0.2, model: L('10') } },
  '18': { class_type: 'CLIPSetLastLayer', _meta: { title: 'CLIP Set Last Layer' }, inputs: { stop_at_clip_layer: -2, clip: L('10', 1) } },
  '19': { class_type: 'ImageScale', _meta: { title: 'Fit Reference' }, inputs: { upscale_method: 'bilinear', width: 896, height: 1152, crop: 'center', image: L('11') } },
  '20': { class_type: 'VAEEncode', _meta: { title: 'VAE Encode (reference)' }, inputs: { pixels: L('19'), vae: L('4', 2) } },
  '21': { class_type: 'PrimitiveStringMultiline', _meta: { title: 'Style Notes' }, inputs: { value: 'Muted teal shadows, orange highlights. Keep horizon low.' } },
};
export const workflow2 = {
  '1': { class_type: 'CheckpointLoaderSimple', _meta: { title: 'Load Checkpoint' }, inputs: { ckpt_name: 'sd15/dreamshaper_8.safetensors' } },
  '2': { class_type: 'CLIPTextEncode', _meta: { title: 'Prompt' }, inputs: { text: 'isometric tiny cabin in a snowy forest, soft light', clip: L('1', 1) } },
  '3': { class_type: 'CLIPTextEncode', _meta: { title: 'Negative' }, inputs: { text: 'ugly, deformed', clip: L('1', 1) } },
  '4': { class_type: 'EmptyLatentImage', _meta: { title: 'Size' }, inputs: { width: 512, height: 512, batch_size: 4 } },
  '5': { class_type: 'KSampler', _meta: { title: 'KSampler' }, inputs: { seed: 7, steps: 20, cfg: 7, sampler_name: 'euler_ancestral', scheduler: 'normal', denoise: 1, model: L('1'), positive: L('2'), negative: L('3'), latent_image: L('4') } },
  '6': { class_type: 'VAEDecode', _meta: { title: 'VAE Decode' }, inputs: { samples: L('5'), vae: L('1', 2) } },
  '7': { class_type: 'SaveImage', _meta: { title: 'Save' }, inputs: { filename_prefix: 'cabin', images: L('6') } },
};
const INT = (d, min, max, step = 1, extra = {}) => ['INT', { default: d, min, max, step, ...extra }];
const FLOAT = (d, min, max, step = 0.01, extra = {}) => ['FLOAT', { default: d, min, max, step, ...extra }];
const COMBO = (opts, extra = {}) => [opts, extra];
const SAMPLERS = ['euler', 'euler_ancestral', 'heun', 'dpm_2', 'dpm_2_ancestral', 'lms', 'dpm_fast', 'dpmpp_2s_ancestral', 'dpmpp_sde', 'dpmpp_2m', 'dpmpp_2m_sde', 'dpmpp_3m_sde', 'ddim', 'uni_pc', 'lcm'];
const SCHED = ['normal', 'karras', 'exponential', 'sgm_uniform', 'simple', 'ddim_uniform', 'beta'];
export const CKPTS = ['sdxl/juggernautXL_v9.safetensors', 'sdxl/sd_xl_base_1.0.safetensors', 'sd15/dreamshaper_8.safetensors', 'flux/flux1-dev-fp8.safetensors'];
export const LORAS = ['film_grain_xl.safetensors', 'detail_tweaker_xl.safetensors', 'watercolor_v2.safetensors'];
export const UPS = ['4x-UltraSharp.pth', 'RealESRGAN_x4plus.pth'];
const METHODS = ['nearest-exact', 'bilinear', 'area', 'bicubic', 'lanczos'];
const n = (display_name, category, required, output, extra = {}) => ({ input: { required, ...(extra.optional ? { optional: extra.optional } : {}) }, input_order: { required: Object.keys(required) }, output, output_is_list: output.map(() => false), output_name: output, name: display_name.replace(/\W/g, ''), display_name, description: '', python_module: 'nodes', category, output_node: !!extra.output_node });
export const objectInfo = {
  KSampler: n('KSampler', 'sampling', { model: ['MODEL'], seed: INT(0, 0, 0xffffffffffffffff, 1, { control_after_generate: true }), steps: INT(20, 1, 10000), cfg: FLOAT(8, 0, 100, 0.1, { round: 0.01 }), sampler_name: COMBO(SAMPLERS), scheduler: COMBO(SCHED), positive: ['CONDITIONING'], negative: ['CONDITIONING'], latent_image: ['LATENT'], denoise: FLOAT(1, 0, 1, 0.01) }, ['LATENT']),
  CheckpointLoaderSimple: n('Load Checkpoint', 'loaders', { ckpt_name: COMBO(CKPTS) }, ['MODEL', 'CLIP', 'VAE']),
  EmptyLatentImage: n('Empty Latent Image', 'latent', { width: INT(512, 16, 16384, 8), height: INT(512, 16, 16384, 8), batch_size: INT(1, 1, 4096) }, ['LATENT']),
  CLIPTextEncode: n('CLIP Text Encode (Prompt)', 'conditioning', { text: ['STRING', { multiline: true, dynamicPrompts: true }], clip: ['CLIP'] }, ['CONDITIONING']),
  VAEDecode: n('VAE Decode', 'latent', { samples: ['LATENT'], vae: ['VAE'] }, ['IMAGE']),
  VAEEncode: n('VAE Encode', 'latent', { pixels: ['IMAGE'], vae: ['VAE'] }, ['LATENT']),
  SaveImage: n('Save Image', 'image', { images: ['IMAGE'], filename_prefix: ['STRING', { default: 'ComfyUI' }] }, [], { output_node: true }),
  PreviewImage: n('Preview Image', 'image', { images: ['IMAGE'] }, [], { output_node: true }),
  LoraLoader: n('Load LoRA', 'loaders', { model: ['MODEL'], clip: ['CLIP'], lora_name: COMBO(LORAS), strength_model: FLOAT(1, -100, 100, 0.01), strength_clip: FLOAT(1, -100, 100, 0.01) }, ['MODEL', 'CLIP']),
  LoadImage: n('Load Image', 'image', { image: COMBO(['reference_cliff.png', 'portrait_ref.png', 'texture_rock.jpg'], { image_upload: true }) }, ['IMAGE', 'MASK']),
  UpscaleModelLoader: n('Load Upscale Model', 'loaders', { model_name: COMBO(UPS) }, ['UPSCALE_MODEL']),
  ImageUpscaleWithModel: n('Upscale Image (using Model)', 'image/upscaling', { upscale_model: ['UPSCALE_MODEL'], image: ['IMAGE'] }, ['IMAGE']),
  ImageScaleBy: n('Upscale Image By', 'image/upscaling', { image: ['IMAGE'], upscale_method: COMBO(METHODS), scale_by: FLOAT(1, 0.01, 8, 0.01) }, ['IMAGE']),
  ImageScale: n('Upscale Image', 'image/upscaling', { image: ['IMAGE'], upscale_method: COMBO(METHODS), width: INT(512, 0, 16384, 1), height: INT(512, 0, 16384, 1), crop: COMBO(['disabled', 'center']) }, ['IMAGE']),
  ImageSharpen: n('Image Sharpen', 'image/postprocessing', { image: ['IMAGE'], sharpen_radius: INT(1, 1, 31), sigma: FLOAT(1, 0.1, 10, 0.01), alpha: FLOAT(1, 0, 5, 0.01) }, ['IMAGE']),
  ImageBlur: n('Image Blur', 'image/postprocessing', { image: ['IMAGE'], blur_radius: INT(1, 1, 31), sigma: FLOAT(1, 0.1, 10, 0.1) }, ['IMAGE']),
  ImageBlend: n('Image Blend', 'image/postprocessing', { image1: ['IMAGE'], image2: ['IMAGE'], blend_factor: FLOAT(0.5, 0, 1, 0.01), blend_mode: COMBO(['normal', 'multiply', 'screen', 'overlay', 'soft_light', 'difference']) }, ['IMAGE']),
  FreeU_V2: n('FreeU_V2', 'model_patches', { model: ['MODEL'], b1: FLOAT(1.3, 0, 10, 0.01), b2: FLOAT(1.4, 0, 10, 0.01), s1: FLOAT(0.9, 0, 10, 0.01), s2: FLOAT(0.2, 0, 10, 0.01) }, ['MODEL']),
  CLIPSetLastLayer: n('CLIP Set Last Layer', 'conditioning', { clip: ['CLIP'], stop_at_clip_layer: INT(-1, -24, -1, 1) }, ['CLIP']),
  PrimitiveStringMultiline: n('String (Multiline)', 'utils/primitive', { value: ['STRING', { multiline: true }] }, ['STRING']),
};

// A large workflow for the Run page benchmark (scripts/perf/nav-bench.mjs --scenario run): 50 nodes, three subgraphs
// (one nested), most of them with option and model pickers. Invented values only.
const SAMPLER_INPUTS = { steps: 24, cfg: 5.5, sampler_name: 'dpmpp_2m', scheduler: 'karras', denoise: 1 };
export const bigWorkflow = {
  '1': { class_type: 'CheckpointLoaderSimple', _meta: { title: 'Base Checkpoint' }, inputs: { ckpt_name: 'sdxl/juggernautXL_v9.safetensors' } },
  '2': { class_type: 'LoraLoader', _meta: { title: 'Style LoRA' }, inputs: { lora_name: 'film_grain_xl.safetensors', strength_model: 0.7, strength_clip: 0.7, model: L('1'), clip: L('1', 1) } },
  '3': { class_type: 'LoraLoader', _meta: { title: 'Detail LoRA' }, inputs: { lora_name: 'detail_tweaker_xl.safetensors', strength_model: 0.4, strength_clip: 0.4, model: L('2'), clip: L('2', 1) } },
  '4': { class_type: 'CLIPTextEncode', _meta: { title: 'Positive Prompt' }, inputs: { text: 'a harbour at dawn, fishing boats, gulls, low mist, soft pastel light, 50mm, film grain, highly detailed', clip: L('3', 1) } },
  '5': { class_type: 'CLIPTextEncode', _meta: { title: 'Negative Prompt' }, inputs: { text: 'blurry, lowres, watermark, text, oversaturated, extra limbs', clip: L('3', 1) } },
  '6': { class_type: 'CLIPTextEncodeSDXL', _meta: { title: 'SDXL Refiner Prompt' }, inputs: { width: 1024, height: 1024, crop_w: 0, crop_h: 0, target_width: 1024, target_height: 1024, text_g: 'harbour at dawn, mist', text_l: 'pastel, film grain', clip: L('3', 1) } },
  '7': { class_type: 'EmptyLatentImage', _meta: { title: 'Canvas' }, inputs: { width: 1024, height: 1344, batch_size: 1 } },
  '8': { class_type: 'KSampler', _meta: { title: 'Main Sampler' }, inputs: { seed: 918273645, ...SAMPLER_INPUTS, model: L('3'), positive: L('4'), negative: L('5'), latent_image: L('7') } },
  '9': { class_type: 'VAEDecode', _meta: { title: 'VAE Decode' }, inputs: { samples: L('8'), vae: L('1', 2) } },
  '10': { class_type: 'SaveImage', _meta: { title: 'Save' }, inputs: { filename_prefix: 'portal/harbour', images: L('50:6') } },
  '11': { class_type: 'PreviewImage', _meta: { title: 'Preview' }, inputs: { images: L('9') } },
  '12': { class_type: 'LoadImage', _meta: { title: 'Reference' }, inputs: { image: 'reference_cliff.png' } },
  '13': { class_type: 'ImageScale', _meta: { title: 'Fit Reference' }, inputs: { upscale_method: 'bilinear', width: 1024, height: 1344, crop: 'center', image: L('12') } },
  '14': { class_type: 'UNETLoader', _meta: { title: 'Flux UNet' }, inputs: { unet_name: 'flux1-dev-fp8.safetensors', weight_dtype: 'fp8_e4m3fn' } },
  '15': { class_type: 'VAELoader', _meta: { title: 'Flux VAE' }, inputs: { vae_name: 'ae.safetensors' } },
  '16': { class_type: 'DualCLIPLoader', _meta: { title: 'Flux CLIP' }, inputs: { clip_name1: 't5xxl_fp8.safetensors', clip_name2: 'clip_l.safetensors', type: 'flux' } },
  '17': { class_type: 'PrimitiveStringMultiline', _meta: { title: 'Art Direction' }, inputs: { value: 'Cool blues in the water, warm sky. Keep the horizon at a third.' } },
  '18': { class_type: 'CLIPSetLastLayer', _meta: { title: 'CLIP Skip' }, inputs: { stop_at_clip_layer: -2, clip: L('1', 1) } },
  // Subgraph 30: a two-pass sampler with a nested upscale step.
  '30:1': { class_type: 'KSamplerAdvanced', _meta: { title: 'Second Pass' }, inputs: { add_noise: 'enable', noise_seed: 5550123, ...SAMPLER_INPUTS, start_at_step: 12, end_at_step: 10000, return_with_leftover_noise: 'disable', model: L('3'), positive: L('4'), negative: L('5'), latent_image: L('30:9:4') } },
  '30:2': { class_type: 'KSamplerSelect', _meta: { title: 'Sampler' }, inputs: { sampler_name: 'euler' } },
  '30:3': { class_type: 'BasicScheduler', _meta: { title: 'Scheduler' }, inputs: { scheduler: 'simple', steps: 20, denoise: 0.6, model: L('14') } },
  '30:4': { class_type: 'RandomNoise', _meta: { title: 'Noise' }, inputs: { noise_seed: 424242 } },
  '30:5': { class_type: 'SamplerCustomAdvanced', _meta: { title: 'Custom Sampler' }, inputs: { noise: L('30:4'), guider: L('40:5'), sampler: L('30:2'), sigmas: L('30:3'), latent_image: L('7') } },
  '30:6': { class_type: 'CLIPTextEncode', _meta: { title: 'Second Pass Prompt' }, inputs: { text: 'sharper rigging, crisp reflections', clip: L('16') } },
  '30:7': { class_type: 'LoraLoader', _meta: { title: 'Pass LoRA' }, inputs: { lora_name: 'watercolor_v2.safetensors', strength_model: 0.3, strength_clip: 0.3, model: L('3'), clip: L('3', 1) } },
  '30:8': { class_type: 'ImageScaleBy', _meta: { title: 'Pre-scale' }, inputs: { upscale_method: 'lanczos', scale_by: 1.5, image: L('9') } },
  '30:9:1': { class_type: 'UpscaleModelLoader', _meta: { title: 'Upscale Model' }, inputs: { model_name: '4x-UltraSharp.pth' } },
  '30:9:2': { class_type: 'ImageUpscaleWithModel', _meta: { title: 'Upscale' }, inputs: { upscale_model: L('30:9:1'), image: L('30:8') } },
  '30:9:3': { class_type: 'ImageScale', _meta: { title: 'Downscale' }, inputs: { upscale_method: 'area', width: 1536, height: 2016, crop: 'disabled', image: L('30:9:2') } },
  '30:9:4': { class_type: 'VAEEncode', _meta: { title: 'Re-encode' }, inputs: { pixels: L('30:9:3'), vae: L('1', 2) } },
  // Subgraph 40: a Flux branch.
  '40:1': { class_type: 'KSampler', _meta: { title: 'Flux Sampler' }, inputs: { seed: 31337, ...SAMPLER_INPUTS, cfg: 1, model: L('40:6'), positive: L('40:5'), negative: L('40:3'), latent_image: L('40:7') } },
  '40:2': { class_type: 'CLIPTextEncode', _meta: { title: 'Flux Prompt' }, inputs: { text: 'harbour at dawn, cinematic, volumetric light', clip: L('16') } },
  '40:3': { class_type: 'CLIPTextEncode', _meta: { title: 'Flux Negative' }, inputs: { text: '', clip: L('16') } },
  '40:4': { class_type: 'LoraLoaderModelOnly', _meta: { title: 'Flux LoRA' }, inputs: { lora_name: 'film_grain_xl.safetensors', strength_model: 0.8, model: L('14') } },
  '40:5': { class_type: 'FluxGuidance', _meta: { title: 'Guidance' }, inputs: { guidance: 3.5, conditioning: L('40:2') } },
  '40:6': { class_type: 'ModelSamplingFlux', _meta: { title: 'Model Sampling' }, inputs: { max_shift: 1.15, base_shift: 0.5, width: 1024, height: 1024, model: L('40:4') } },
  '40:7': { class_type: 'EmptySD3LatentImage', _meta: { title: 'Flux Canvas' }, inputs: { width: 1024, height: 1024, batch_size: 1 } },
  '40:8': { class_type: 'VAEDecode', _meta: { title: 'Flux Decode' }, inputs: { samples: L('40:1'), vae: L('15') } },
  '40:9': { class_type: 'PreviewImage', _meta: { title: 'Flux Preview' }, inputs: { images: L('40:8') } },
  '40:10': { class_type: 'KSamplerSelect', _meta: { title: 'Flux Sampler Select' }, inputs: { sampler_name: 'euler' } },
  '40:11': { class_type: 'BasicScheduler', _meta: { title: 'Flux Scheduler' }, inputs: { scheduler: 'beta', steps: 28, denoise: 1, model: L('40:6') } },
  '40:12': { class_type: 'RandomNoise', _meta: { title: 'Flux Noise' }, inputs: { noise_seed: 99 } },
  // Subgraph 50: post-processing.
  '50:1': { class_type: 'ImageBlur', _meta: { title: 'Glow Blur' }, inputs: { blur_radius: 6, sigma: 2, image: L('9') } },
  '50:2': { class_type: 'ImageBlend', _meta: { title: 'Glow Blend' }, inputs: { blend_factor: 0.2, blend_mode: 'screen', image1: L('9'), image2: L('50:1') } },
  '50:3': { class_type: 'ImageSharpen', _meta: { title: 'Sharpen' }, inputs: { sharpen_radius: 1, sigma: 0.6, alpha: 0.4, image: L('50:2') } },
  '50:4': { class_type: 'FreeU_V2', _meta: { title: 'FreeU' }, inputs: { b1: 1.3, b2: 1.4, s1: 0.9, s2: 0.2, model: L('3') } },
  '50:5': { class_type: 'ImageScaleBy', _meta: { title: 'Final Scale' }, inputs: { upscale_method: 'bicubic', scale_by: 1, image: L('50:3') } },
  '50:6': { class_type: 'ImageScale', _meta: { title: 'Final Size' }, inputs: { upscale_method: 'lanczos', width: 2048, height: 2688, crop: 'disabled', image: L('50:5') } },
  '50:7': { class_type: 'LoadImage', _meta: { title: 'Texture' }, inputs: { image: 'texture_rock.jpg' } },
  '50:8': { class_type: 'SaveImage', _meta: { title: 'Save Final' }, inputs: { filename_prefix: 'portal/harbour_final', images: L('50:6') } },
};
const DTYPES = ['default', 'fp8_e4m3fn', 'fp8_e5m2'];
Object.assign(objectInfo, {
  CLIPTextEncodeSDXL: n('CLIP Text Encode SDXL', 'advanced/conditioning', { clip: ['CLIP'], width: INT(1024, 0, 16384), height: INT(1024, 0, 16384), crop_w: INT(0, 0, 16384), crop_h: INT(0, 0, 16384), target_width: INT(1024, 0, 16384), target_height: INT(1024, 0, 16384), text_g: ['STRING', { multiline: true }], text_l: ['STRING', { multiline: true }] }, ['CONDITIONING']),
  UNETLoader: n('Load Diffusion Model', 'advanced/loaders', { unet_name: COMBO(['flux1-dev-fp8.safetensors', 'flux1-schnell.safetensors']), weight_dtype: COMBO(DTYPES) }, ['MODEL']),
  VAELoader: n('Load VAE', 'loaders', { vae_name: COMBO(['ae.safetensors', 'sdxl_vae.safetensors']) }, ['VAE']),
  DualCLIPLoader: n('DualCLIPLoader', 'advanced/loaders', { clip_name1: COMBO(['t5xxl_fp8.safetensors', 'clip_l.safetensors']), clip_name2: COMBO(['clip_l.safetensors', 't5xxl_fp8.safetensors']), type: COMBO(['sdxl', 'sd3', 'flux']) }, ['CLIP']),
  KSamplerAdvanced: n('KSampler (Advanced)', 'sampling', { model: ['MODEL'], add_noise: COMBO(['enable', 'disable']), noise_seed: INT(0, 0, 0xffffffffffffffff, 1, { control_after_generate: true }), steps: INT(20, 1, 10000), cfg: FLOAT(8, 0, 100, 0.1), sampler_name: COMBO(SAMPLERS), scheduler: COMBO(SCHED), positive: ['CONDITIONING'], negative: ['CONDITIONING'], latent_image: ['LATENT'], start_at_step: INT(0, 0, 10000), end_at_step: INT(10000, 0, 10000), return_with_leftover_noise: COMBO(['disable', 'enable']) }, ['LATENT']),
  KSamplerSelect: n('KSamplerSelect', 'sampling/custom_sampling/samplers', { sampler_name: COMBO(SAMPLERS) }, ['SAMPLER']),
  BasicScheduler: n('BasicScheduler', 'sampling/custom_sampling/schedulers', { model: ['MODEL'], scheduler: COMBO(SCHED), steps: INT(20, 1, 10000), denoise: FLOAT(1, 0, 1, 0.01) }, ['SIGMAS']),
  RandomNoise: n('RandomNoise', 'sampling/custom_sampling/noise', { noise_seed: INT(0, 0, 0xffffffffffffffff, 1, { control_after_generate: true }) }, ['NOISE']),
  SamplerCustomAdvanced: n('SamplerCustomAdvanced', 'sampling/custom_sampling', { noise: ['NOISE'], guider: ['GUIDER'], sampler: ['SAMPLER'], sigmas: ['SIGMAS'], latent_image: ['LATENT'] }, ['LATENT', 'LATENT']),
  LoraLoaderModelOnly: n('LoraLoaderModelOnly', 'loaders', { model: ['MODEL'], lora_name: COMBO(LORAS), strength_model: FLOAT(1, -100, 100, 0.01) }, ['MODEL']),
  FluxGuidance: n('FluxGuidance', 'advanced/conditioning/flux', { conditioning: ['CONDITIONING'], guidance: FLOAT(3.5, 0, 100, 0.1) }, ['CONDITIONING']),
  ModelSamplingFlux: n('ModelSamplingFlux', 'advanced/model', { model: ['MODEL'], max_shift: FLOAT(1.15, 0, 100, 0.01), base_shift: FLOAT(0.5, 0, 100, 0.01), width: INT(1024, 16, 16384, 8), height: INT(1024, 16, 16384, 8) }, ['MODEL']),
  EmptySD3LatentImage: n('EmptySD3LatentImage', 'latent/sd3', { width: INT(1024, 16, 16384, 16), height: INT(1024, 16, 16384, 16), batch_size: INT(1, 1, 4096) }, ['LATENT']),
});
