import { randomInt } from 'node:crypto'

/** DashScope / MuleRouter typical seed range */
export const SEED_MAX = 2147483647

/**
 * When the client omits seed (or sends 0 / invalid), pick a random integer for the upstream request.
 */
export function resolveSeedOptional(seed: number | undefined | null): number {
  if (seed === undefined || seed === null || !Number.isFinite(seed)) {
    return randomInt(1, SEED_MAX + 1)
  }
  const s = Math.floor(seed)
  if (s <= 0) {
    return randomInt(1, SEED_MAX + 1)
  }
  return Math.min(SEED_MAX, s)
}
