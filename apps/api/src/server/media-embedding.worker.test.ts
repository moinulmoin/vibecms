/// <reference types="@cloudflare/vitest-pool-workers" />
/// <reference types="@cloudflare/vitest-pool-workers/types" />
import { env } from 'cloudflare:workers'
import { applyD1Migrations, type D1Migration } from 'cloudflare:test'
import { beforeAll, describe, expect, inject, it } from 'vitest'
import { app } from '../index'

declare module 'vitest' { interface ProvidedContext { migrations: D1Migration[] } }

const siteId = 'media-embed-site'
const workspaceId = 'media-embed-ws'
const assetId = 'media-embed-asset'

beforeAll(async () => {
  await applyD1Migrations(env.DB, inject('migrations') as D1Migration[])
  await env.DB.prepare('INSERT INTO workspaces (id, name, slug, created_at, updated_at) VALUES (?, ?, ?, 1, 1)')
    .bind(workspaceId, 'Media embed', workspaceId).run()
  await env.DB.prepare('INSERT INTO sites (id, workspace_id, name, slug, created_at, updated_at) VALUES (?, ?, ?, ?, 1, 1)')
    .bind(siteId, workspaceId, 'Media embed', siteId).run()
  await env.DB.prepare(`INSERT INTO assets (id, site_id, r2_key, filename, mime_type, size_bytes, created_by_type, created_by_id, created_at, updated_at)
    VALUES (?, ?, ?, 'cover.png', 'image/png', 1, 'human', 'media-embed-user', 1, 1)`)
    .bind(assetId, siteId, `media-embed/${assetId}`).run()
  await env.ASSETS_BUCKET.put(`media-embed/${assetId}`, new Uint8Array([1]))
})

const get = (path: string) => app.fetch(new Request(`https://app.basedui.dev${path}`), env)

describe('public media embedding', () => {
  it('lets any site embed a published image', async () => {
    const response = await get(`/media-assets/${assetId}`)

    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('image/png')
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN')
    expect(response.headers.get('strict-transport-security')).toContain('max-age=')
  })

  it('answers a HEAD for the image with the same embedding policy', async () => {
    const response = await app.fetch(new Request(`https://app.basedui.dev/media-assets/${assetId}`, { method: 'HEAD' }), env)

    expect(response.status).toBe(200)
    expect(response.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
  })

  it('keeps the same-origin resource policy on every other route', async () => {
    for (const path of ['/api/health/live', '/api/dashboard/context', '/.well-known/mcp/server-card.json', '/api/v1/site', `/media-assets/${assetId}/extra`, '/media-assets/']) {
      const response = await get(path)
      expect(response.headers.get('cross-origin-resource-policy'), path).toBe('same-origin')
      expect(response.headers.get('cross-origin-opener-policy'), path).toBe('same-origin')
    }
  })
})
