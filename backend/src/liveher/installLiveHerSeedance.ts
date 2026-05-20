import type { RequestHandler, Router } from 'express'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

/**
 * `live_her_generation/auto-comfy/backend` 의 Seedance 라우터를 LiveHer API 안에 붙입니다.
 * 별도 auto-comfy 프로세스 없이 같은 포트(기본 3004)에서 동작합니다.
 *
 * POST `/automation/scan` · `/automation/run` 에는 LiveHer 정책으로
 * `neutralOnlyFirstFrame: true` 를 항상 병합합니다.
 */
export async function installLiveHerSeedance(
  liveherRouter: Router,
): Promise<void> {
  const here = dirname(fileURLToPath(import.meta.url))
  const repoRoot = join(here, '..', '..', '..')
  const modulePath = join(
    repoRoot,
    'auto-comfy',
    'backend',
    'src',
    'seedance',
    'createSeedanceRouter.js',
  )

  let createSeedanceRouter: () => Router
  try {
    const mod = (await import(pathToFileURL(modulePath).href)) as {
      createSeedanceRouter: () => Router
    }
    createSeedanceRouter = mod.createSeedanceRouter
  } catch (e) {
    console.warn(
      '[liveher] Seedance not mounted — could not load auto-comfy router:',
      e instanceof Error ? e.message : e,
    )
    console.warn(`[liveher] Expected module at: ${modulePath}`)
    return
  }

  const seedanceRouter = createSeedanceRouter()

  const mergeNeutralOnlyFirstFrame: RequestHandler = (req, _res, next) => {
    if (
      req.method === 'POST' &&
      (req.path === '/automation/scan' || req.path === '/automation/run')
    ) {
      const b =
        req.body && typeof req.body === 'object' && !Array.isArray(req.body)
          ? (req.body as Record<string, unknown>)
          : {}
      req.body = { ...b, neutralOnlyFirstFrame: true }
    }
    next()
  }

  liveherRouter.use('/seedance', mergeNeutralOnlyFirstFrame, seedanceRouter)
  console.log(
    '[liveher] Seedance mounted at /api/liveher/seedance (neutralOnlyFirstFrame forced on automation scan/run)',
  )
}
