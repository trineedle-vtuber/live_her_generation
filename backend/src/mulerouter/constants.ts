/**
 * Z-Image Spicy defaults `prompt_extend` to true — always send `false` explicitly.
 * https://mulerouter.ai/docs/api-reference/endpoint/carrothub/z-image-spicy/
 */
export const PROMPT_EXTEND = false as const

export const Z_IMAGE_SPICY_PATH = '/vendors/carrothub/v1/z-image-spicy/generation'

/**
 * Alibaba Qwen Image Edit Max — 1–3 input images, matches Model Studio multi-image edit.
 * https://mulerouter.ai/docs/api-reference/endpoint/alibaba/qwen-image-edit-max/generation.md
 */
export const QWEN_IMAGE_EDIT_MAX_PATH =
  '/vendors/alibaba/v1/qwen-image-edit-max/generation'

/** Wan-2.2 Spicy I2V — prompt_extend defaults true; keep false. */
export const WAN22_I2V_SPICY_PATH =
  '/vendors/carrothub/v1/wan2.2-i2v-spicy/generation'

/** Wan 2.7 Spicy I2V (720p / 1080p, duration 2–15s). */
export const WAN27_I2V_SPICY_PATH =
  '/vendors/carrothub/v1/wan2.7-i2v-spicy/generation'

/** Wan 2.6 image-to-image (Alibaba via MuleRouter), up to 3 reference images. */
export const WAN26_IMAGE_PATH = '/vendors/alibaba/v1/wan2.6-image/generation'
