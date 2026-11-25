import 'dotenv/config'
import { join, resolve } from 'path'

const DEFAULT_MULE_ROUTER_BASE = 'https://api.mulerouter.ai'

export function getMuleRouterBaseUrl(): string {
  const override = process.env.MULEROUTER_BASE_URL?.trim()
  if (override) return override.replace(/\/$/, '')
  return DEFAULT_MULE_ROUTER_BASE
}

export function getMuleRouterApiKey(): string {
  const key = process.env.MULEROUTER_API_KEY?.trim()
  if (!key) {
    throw new Error('Missing MULEROUTER_API_KEY in environment.')
  }
  return key
}

export const serverPort = Number(process.env.PORT) || 3004

const DEFAULT_XAI_BASE = 'https://api.x.ai/v1'

export function getXaiBaseUrl(): string {
  const override = process.env.XAI_BASE_URL?.trim()
  if (override) return override.replace(/\/$/, '')
  return DEFAULT_XAI_BASE
}

export function getXaiApiKey(): string {
  const key = process.env.XAI_API_KEY?.trim()
  if (!key) {
    throw new Error('Missing XAI_API_KEY in environment.')
  }
  return key
}

/**
 * Default when request body omits `model`.
 * Use IDs from https://docs.x.ai/docs/models or your console (e.g. grok-4-0709).
 */
export function getXaiGrokModelDefault(): string {
  const m = process.env.XAI_GROK_MODEL?.trim()
  return m || 'grok-4-0709'
}

/** ComfyUI HTTP API base (RunPod / local). No trailing slash. */
export function getComfyUiApiUrl(): string {
  return (process.env.COMFYUI_API_URL ?? '').trim().replace(/\/$/, '')
}

export function getBytePlusApiBase(): string {
  return (
    process.env.BYTEPLUS_API_BASE?.trim() ||
    'https://ark.ap-southeast.bytepluses.com'
  ).replace(/\/$/, '')
}

export function getArkApiKey(): string | undefined {
  const k = process.env.ARK_API_KEY?.trim()
  return k || undefined
}

/**
 * BytePlus ModelArk 영상 생성(Seedance) 요청 JSON 의 `model` 필드.
 * 추론 엔드포인트 ID(`ep-…`) 또는 파운데이션 Model ID.
 */
export function getSeedanceApiModel(): string {
  const m = process.env.SEEDANCE_MODEL?.trim()
  if (!m) {
    throw new Error('Missing SEEDANCE_MODEL in environment.')
  }
  return m
}

/**
 * SeeDream(및 동일 Ark 이미지 태스크 API) 요청 JSON 의 **`model` 필드**에 넣는 문자열.
 *
 * BytePlus ModelArk 규칙 ([표준 추론 엔드포인트](https://docs.byteplus.com/en/docs/ModelArk/1099522)):
 * 콘솔에서 만든 **Inference Endpoint** 를 쓸 때는 SDK 예시처럼 `model` 에 **Endpoint ID** (`ep-…`)만 넣습니다.
 * 파운데이션 모델을 엔드포인트 없이 직접 호출할 때는 [모델 목록](https://docs.byteplus.com/en/docs/ModelArk/1330310) 의 전체 Model ID 를 넣습니다.
 * 이미지 생성 API 개요: [Image generation API](https://docs.byteplus.com/en/docs/ModelArk/1541523).
 *
 * 환경 변수 우선순위: `SEEDREAM_MODEL` → `SEEDREAM_ENDPOINT_ID`(예전 이름, 동일 의미) → 기본값 `seedream-4-5-251128`.
 */
export function getSeedreamApiModel(): string {
  const explicit = process.env.SEEDREAM_MODEL?.trim()
  if (explicit) return explicit
  const legacy = process.env.SEEDREAM_ENDPOINT_ID?.trim()
  if (legacy) return legacy
  return 'seedream-4-5-251128'
}

/** @deprecated {@link getSeedreamApiModel} 과 동일 — 이름만 예전 관례. */
export function getSeedreamEndpointId(): string {
  return getSeedreamApiModel()
}

/**
 * Path to the Moody Face-Swap workflow JSON. The current `V2` file is exported in
 * ComfyUI **API JSON** format already (no LiteGraph→API conversion required), so
 * `/faceswap/legacy/run` parses and patches it directly.
 *
 * `MOODY_WORKFLOW_API_JSON_PATH` env override takes precedence (back-compat name);
 * falls back to legacy `MOODY_WORKFLOW_UI_PATH`.
 */
export function getMoodyWorkflowApiPath(): string {
  const apiOverride = process.env.MOODY_WORKFLOW_API_JSON_PATH?.trim()
  if (apiOverride) return apiOverride
  const legacyOverride = process.env.MOODY_WORKFLOW_UI_PATH?.trim()
  if (legacyOverride) return legacyOverride
  return join(process.cwd(), '..', 'liveher work flow', 'Moody Zimage i2i Simple Workflow_inpaint - V2.json')
}

/**
 * auto-comfy `workspace.service` 와 동일: Google Drive 데스크톱 동기화 폴더 등 프로젝트 루트.
 * `PROJECT_DRIVE_ROOT` 가 없으면 `backend/workspace` (cwd 기준)를 사용합니다.
 */
export function getProjectDriveRoot(): string {
  const raw = process.env.PROJECT_DRIVE_ROOT?.trim()
  if (raw) return resolve(raw)
  return resolve(process.cwd(), 'workspace')
}

/**
 * LiveHer 전용 작업공간 루트.
 * 기본은 `getProjectDriveRoot()` 와 같은 값(=auto-comfy와 폴더 트리 공유)이며,
 * `LIVEHER_DRIVE_ROOT` 가 지정되면 LiveHer 만 별도 루트로 분리한다.
 */
export function getLiveHerDriveRoot(): string {
  const raw = process.env.LIVEHER_DRIVE_ROOT?.trim()
  if (raw) return resolve(raw)
  return getProjectDriveRoot()
}


/** OpenAI API base (GPT Image 등). 기본 https://api.openai.com */
export function getOpenAiBaseUrl(): string {
  const o = process.env.OPENAI_BASE_URL?.trim()
  if (o) return o.replace(/\/$/, '')
  return 'https://api.openai.com'
}

export function getOpenAiApiKey(): string {
  const key = process.env.OPENAI_API_KEY?.trim()
  if (!key) {
    throw new Error('Missing OPENAI_API_KEY in environment.')
  }
  return key
}

/** `POST /v1/images/generations` · `POST /v1/images/edits` axios 타임아웃(ms). 미설정 시 15분. */
export function getOpenAiImageRequestTimeoutMs(): number {
  const raw = process.env.OPENAI_IMAGE_TIMEOUT_MS?.trim()
  const fallback = 900_000
  if (!raw) return fallback
  const n = Number.parseInt(raw, 10)
  if (!Number.isFinite(n) || n < 60_000) return fallback
  return Math.min(n, 3_600_000)
}
