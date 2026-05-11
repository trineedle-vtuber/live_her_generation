# Moody Z-Image inpaint workflow → Comfy API JSON

The UI workflow lives at repo root:

`liveher work flow/Moody Zimage i2i Simple Workflow_inpaint - V2.json`

Comfy’s `/prompt` API expects **API-format** JSON (object keyed by node id string), not the lite-graph UI export.

## Option A — Recommended (manual export)

1. Open the workflow in ComfyUI (same custom nodes / versions as production).
2. **Workflow → Export (API)** (wording depends on Comfy version).
3. Save as e.g. `backend/workflows/moody-zimage-inpaint-api.json`.
4. Set env **`MOODY_WORKFLOW_API_JSON_PATH`** to that absolute path.  
   The LiveHer backend will load this file directly and only patch runtime fields (LoadImage filename, prefix text, optional seed).

## Option B — Automatic conversion (default)

If **`MOODY_WORKFLOW_API_JSON_PATH`** is unset, the server loads the UI JSON path from **`MOODY_WORKFLOW_UI_PATH`** (default: repo `liveher work flow/...`) and converts it using **`GET /object_info`** from your Comfy instance (`COMFYUI_API_URL`).  
Conversion can fail if node/widget layouts differ from what the converter expects; use Option A if queue validation errors occur.

## Patched node IDs (lite graph)

These match the checked-in Moody UI workflow:

| Role | Node id |
|------|---------|
| LoadImage (RGB + alpha mask) | `492` |
| Additional prompt prefix (`PrimitiveStringMultiline`) | `500` |
| Main SaveImage output | `9` |

Override IDs in code via `backend/src/liveher/constants.ts` (`MOODY_NODE_IDS`) if your exported graph differs.

## Runtime patches

- **LoadImage (`492`)** — `inputs.image` set to the uploaded PNG filename on the Comfy server `input` folder.
- **Prefix (`500`)** — `inputs.value` prefixed with the default Chinese beauty prompt (`DEFAULT_FACE_SWAP_PREFIX` in `liveher/constants.ts`), plus optional form field `extraPrefix`.
- **Seed** — optional form field `seed` fills `seed` / `noise_seed` on any node that already exposes those keys after conversion.

## Input image format

Upload a **single PNG** whose **alpha channel** marks the inpaint region (Comfy `LoadImage` mask output). The Face Swap tab builds this from the base image + painted mask.
