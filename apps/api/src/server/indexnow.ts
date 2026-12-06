import { env } from 'cloudflare:workers'
import { changedPostFields, parseIndexNowKey, type PostVersion } from '@vc/core'
import { createDataAccess } from '@vc/db'
import { resolveEffectiveEntitlementForSite } from '@/server/effective-entitlement'
import { scheduleBackground } from '@/server/execution-scope'
import { readLiveVersion } from '@/server/live-post-version'
import { getSitePublicBaseUrl, postPublicUrl } from '@/server/site-public-url'

/**
 * Optional IndexNow pings (Bing, and the engines that share its submissions):
 * off unless the Worker setting `INDEXNOW_KEY` holds a valid key. The public
 * Worker serves that key at `<blog base>/<key>.txt`; after a publish or archive
 * changes what readers see, one POST names the post's public URL(s). The ping
 * runs after the response, times out quickly, and never fails the mutation
 * that triggered it. A 429, a 5xx or a network failure gets exactly one retry
 * after a short wait (the engine's Retry-After within bounds); a second 429
 * sends the same submission once to Bing's own endpoint. At most three
 * requests per change; every rejection is logged with its status, host and
 * the start of the engine's reply.
 */
const INDEXNOW_ENDPOINT = 'https://api.indexnow.org/indexnow'
const INDEXNOW_FALLBACK_ENDPOINT = 'https://www.bing.com/indexnow'
const INDEXNOW_TIMEOUT_MS = 4_000
const INDEXNOW_RETRY_DELAY_MS = 10_000
const INDEXNOW_RETRY_MIN_MS = 2_000
const INDEXNOW_RETRY_MAX_MS = 12_000
const INDEXNOW_LOG_BODY_CHARS = 300
const INDEXNOW_USER_AGENT = 'VibeCMS-IndexNow/1.0 (+https://vibecms.dev)'

/** What was live before a publish or archive; null = IndexNow off or the read failed, so nothing is sent. */
export type LiveSnapshot = { live: PostVersion | null } | null

function log(level: 'info' | 'warn', event: string, fields: Record<string, unknown>) {
  const line = JSON.stringify({ level, event, ...fields })
  if (level === 'warn') console.warn(line)
  else console.info(line)
}

/**
 * Capture the live version before a publish or archive. Reads nothing when
 * IndexNow is off, and never throws: a failed read skips the ping instead of
 * failing the mutation.
 */
export async function captureLiveVersionForIndexNow(siteId: string, postId: string, db: D1Database = env.DB): Promise<LiveSnapshot> {
  if (!parseIndexNowKey(env.INDEXNOW_KEY)) return null
  try {
    return { live: await readLiveVersion(db, siteId, postId) }
  } catch (error) {
    log('warn', 'indexnow_snapshot_failed', { siteId, postId, error: error instanceof Error ? error.name : 'unknown' })
    return null
  }
}

async function submitLiveChange(db: D1Database, key: string, siteId: string, postId: string, before: PostVersion | null) {
  const after = await readLiveVersion(db, siteId, postId)
  if (!before && !after) return
  if (before && after && changedPostFields(before, after).length === 0) return
  const data = createDataAccess(db)
  const [site, suspension, entitlement] = await Promise.all([
    data.sites.getCurrentSite(siteId),
    data.sites.getSuspension(siteId),
    resolveEffectiveEntitlementForSite(siteId),
  ])
  // Same serving rule as the public Worker: a suspended or paused blog shows the paused page.
  if (!site || suspension || entitlement.servingPaused) return
  const base = await getSitePublicBaseUrl(siteId, site.slug)
  if (!base?.startsWith('https://')) return
  const slugs = new Set([before?.slug, after?.slug].filter((slug): slug is string => Boolean(slug)))
  const urlList = [...slugs].map((slug) => postPublicUrl(base, { status: 'published', slug })!)
  const body = JSON.stringify({ host: new URL(base).hostname, key, keyLocation: `${base}/${key}.txt`, urlList })
  const attempt = async (endpoint: string, n: number) => {
    const result = await sendOnce(endpoint, body, key)
    log(result.ok ? 'info' : 'warn', 'indexnow_submitted', { siteId, postId, endpoint: new URL(endpoint).hostname, urls: urlList.length, attempt: n, ...result.fields })
    return result
  }
  const first = await attempt(INDEXNOW_ENDPOINT, 1)
  if (first.ok || first.retryAfterMs === null) return
  await scheduler.wait(first.retryAfterMs)
  const second = await attempt(INDEXNOW_ENDPOINT, 2)
  if (second.fields.status === 429) await attempt(INDEXNOW_FALLBACK_ENDPOINT, 3)
}

type Attempt = { ok: boolean; retryAfterMs: number | null; fields: Record<string, unknown> }

async function sendOnce(endpoint: string, body: string, key: string): Promise<Attempt> {
  let response: Response
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': INDEXNOW_USER_AGENT },
      body,
      signal: AbortSignal.timeout(INDEXNOW_TIMEOUT_MS),
    })
  } catch (error) {
    return { ok: false, retryAfterMs: INDEXNOW_RETRY_DELAY_MS, fields: { error: error instanceof Error ? error.name : 'unknown' } }
  }
  if (response.ok) {
    await response.body?.cancel()
    return { ok: true, retryAfterMs: null, fields: { status: response.status } }
  }
  const reply = (await readStart(response, key).catch(() => '')).replaceAll(key, '[key]').slice(0, INDEXNOW_LOG_BODY_CHARS)
  const retryable = response.status === 429 || response.status >= 500
  return {
    ok: false,
    retryAfterMs: retryable ? retryDelay(response.headers.get('retry-after')) : null,
    fields: { status: response.status, body: reply, retryAfter: response.headers.get('retry-after')?.slice(0, 64) ?? null },
  }
}

async function readStart(response: Response, key: string): Promise<string> {
  if (!response.body) return ''
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  try {
    while (text.length < INDEXNOW_LOG_BODY_CHARS + key.length) {
      const { done, value } = await reader.read()
      if (done) break
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return text
}

function retryDelay(header: string | null): number {
  const seconds = header?.trim() ? Number(header) : Number.NaN
  const ms = Number.isFinite(seconds) && seconds >= 0 ? seconds * 1000 : INDEXNOW_RETRY_DELAY_MS
  return Math.min(INDEXNOW_RETRY_MAX_MS, Math.max(INDEXNOW_RETRY_MIN_MS, ms))
}

/**
 * The key and key-file address an integration needs to submit this blog's
 * URLs itself (GET /site `indexNow`). Null under the same rule as our own
 * submissions: IndexNow off, no public https address, or a suspended or
 * paused blog.
 */
export async function indexNowSubmitterFor(siteId: string, base: string | null): Promise<{ key: string; keyLocation: string } | null> {
  const key = parseIndexNowKey(env.INDEXNOW_KEY)
  if (!key || !base?.startsWith('https://')) return null
  const [suspension, entitlement] = await Promise.all([
    createDataAccess(env.DB).sites.getSuspension(siteId),
    resolveEffectiveEntitlementForSite(siteId),
  ])
  if (suspension || entitlement.servingPaused) return null
  return { key, keyLocation: `${base}/${key}.txt` }
}

/** After a publish or archive: tell IndexNow when the post's public page changed. */
export function scheduleIndexNowSubmission(siteId: string, postId: string, before: LiveSnapshot, db: D1Database = env.DB) {
  const key = parseIndexNowKey(env.INDEXNOW_KEY)
  if (!key || !before) return
  scheduleBackground(
    submitLiveChange(db, key, siteId, postId, before.live).catch((error: unknown) => {
      log('warn', 'indexnow_failed', { siteId, postId, error: error instanceof Error ? error.name : 'unknown' })
    }),
  )
}
