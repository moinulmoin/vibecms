import { Hono, type Context } from 'hono'
import { requestId } from 'hono/request-id'
import { secureHeaders } from 'hono/secure-headers'
import { bodyLimit } from 'hono/body-limit'
import { timeout } from 'hono/timeout'
import { HTTPException } from 'hono/http-exception'
import { auth } from '@/server/auth'
import { guardAuthRequest } from '@/server/auth-guards'
import { apiV1App } from '@/server/api/app'
import { handleMcpRequest } from '@/server/mcp'
import { handlePolarWebhook } from '@/server/billing'
import { runScheduledJobs } from '@/server/scheduled-dispatch'
import { handleExport } from '@/server/export'
import { uploadAssetForApp } from '@/server/media'
import { serveAsset } from '@/server/media'
import { rejectCrossOriginBrowserPost } from '@/server/csrf'
import { ensureOnboarding } from '@/server/onboarding'
import { canonicalHostMiddleware } from '@/server/canonical-host-middleware'
import { requireAppFromRequest } from '@/server/session-context'
import { deleteAssetForApp } from '@/server/media'
import { dashboardRoutes } from '@/routes/dashboard'
import { errorEnvelope, jsonAppError } from '@/server/http-errors'
import { runWithExecutionContext } from '@/server/execution-scope'
import { logUnhandledException, redactPathSecrets } from '@/server/request-logging'
import { rpcHandleSubscribe } from '@/rpc/public'
import { autoseopilotRoutes } from '@/routes/autoseopilot'
import { oauthRoutes } from '@/server/oauth'
import rootPackage from '../../../package.json'
import { apiCatalog, mcpServerCard, agentSkillsIndex, isSkillName, skillArtifacts, authMarkdown } from '@vc/config/agent-discovery'

type AppEnv = {
  Bindings: Cloudflare.Env
  Variables: { requestId: string }
}

export const app = new Hono<AppEnv>()

const NO_STORE = 'no-store'
const marketingOrigin = (env: Cloudflare.Env) => `https://${env.PUBLIC_BLOG_DOMAIN}`

function requestLog(c: Context<AppEnv>, status: number, durationMs: number) {
  return {
    service: 'vibecms-api',
    requestId: c.get('requestId'),
    method: c.req.method,
    path: redactPathSecrets(new URL(c.req.url).pathname),
    status,
    durationMs,
    cfRay: c.req.header('cf-ray') ?? null,
  }
}

app.use('*', async (c, next) => {
  const redirect = canonicalHostMiddleware(c.req.raw)
  if (redirect) return redirect
  await next()
})

app.use('*', requestId())
app.use('*', async (c, next) => {
  c.set('requestId', c.get('requestId') ?? crypto.randomUUID())
  await next()
  c.res.headers.set('X-Request-ID', c.get('requestId'))
})

// Published media is embedded by every blog host (custom domains and
// proxied subpaths), so only the media route may be loaded cross-origin.
const MEDIA_ASSET_PATH = /^\/media-assets\/[^/]+$/
const defaultSecureHeaders = secureHeaders()
const mediaSecureHeaders = secureHeaders({ crossOriginResourcePolicy: 'cross-origin' })
app.use('*', (c, next) =>
  ((c.req.method === 'GET' || c.req.method === 'HEAD') && MEDIA_ASSET_PATH.test(c.req.path)
    ? mediaSecureHeaders
    : defaultSecureHeaders)(c, next),
)

app.use('/api/auth/*', bodyLimit({ maxSize: 64 * 1024 }))
app.use('/api/dashboard/*', bodyLimit({ maxSize: 4 * 1024 * 1024 }))
app.use('/api/subscribe', bodyLimit({ maxSize: 4 * 1024 }))
app.use('/api/v1/*', bodyLimit({ maxSize: 16 * 1024 * 1024 }))
app.use('/mcp', bodyLimit({ maxSize: 16 * 1024 * 1024 }))

app.use('*', async (c, next) => {
  const startedAt = Date.now()
  await next()
  const durationMs = Date.now() - startedAt
  if (c.res.status >= 500) {
    console.error(JSON.stringify({ level: 'error', event: 'request_failed', ...requestLog(c, c.res.status, durationMs) }))
  } else if (durationMs >= 1_500) {
    console.warn(JSON.stringify({ level: 'warn', event: 'slow_request', ...requestLog(c, c.res.status, durationMs) }))
  }
})
app.use('/api/auth/*', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})

app.use('/api/dashboard/*', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})

app.use('/api/subscribe', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})

app.use('/api/v1/*', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})

app.use('/mcp', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})

app.use('/internal/*', async (c, next) => {
  c.res.headers.set('Cache-Control', NO_STORE)
  await next()
})
app.use('/oauth/*', async (c, next) => {
  await next()
  c.header('Cache-Control', NO_STORE)
  c.header('Referrer-Policy', 'no-referrer')
})

app.route('/', oauthRoutes)


app.get('/api/health/live', (c) =>
  c.json({
    ok: true,
    service: 'vibecms-api',
    version: c.env.CF_VERSION_METADATA?.id ?? null,
  }),
)

// OpenAI plugin portal domain check: the exact token, plain text, nothing else.
app.get('/.well-known/openai-apps-challenge', (c) => {
  const token = c.env.OPENAI_APPS_CHALLENGE?.trim()
  return token ? c.text(token) : c.notFound()
})
app.get('/.well-known/api-catalog', (c) => c.body(JSON.stringify(apiCatalog(c.env.APP_URL, marketingOrigin(c.env))), 200, { 'Content-Type': 'application/linkset+json; charset=utf-8' }))
app.get('/.well-known/mcp/server-card.json', (c) => c.json(mcpServerCard(c.env.APP_URL, rootPackage.version)))
app.get('/.well-known/agent-skills/index.json', async (c) => c.json(await agentSkillsIndex(c.env.APP_URL.replace(/\/$/, ''))))
app.get('/.well-known/agent-skills/:name/SKILL.md', (c) => {
  const name = c.req.param('name')
  if (!isSkillName(name)) return c.json({ error: 'Not found' }, 404)
  return c.body(skillArtifacts[name], 200, { 'Content-Type': 'text/markdown; charset=utf-8' })
})
app.get('/auth.md', (c) => c.body(authMarkdown(c.env.APP_URL, marketingOrigin(c.env)), 200, { 'Content-Type': 'text/markdown; charset=utf-8' }))
app.get('/openapi.json', (c) => apiV1App.fetch(new Request(new URL('/api/v1/openapi.json', c.req.url), c.req.raw), { requestId: c.get('requestId') }))
app.get('/llms.txt', (c) => c.body(`# vibecms app and API\n\nThe marketing guide is at ${marketingOrigin(c.env)}/llms.txt.\n\n- MCP: ${c.env.APP_URL}/mcp\n- OpenAPI: ${c.env.APP_URL}/openapi.json\n- Authentication: ${c.env.APP_URL}/auth.md\n`, 200, { 'Content-Type': 'text/markdown; charset=utf-8' }))
app.get('/robots.txt', (c) => c.body(`User-agent: *\nDisallow: /\nAllow: /.well-known/\nAllow: /openapi.json\nAllow: /auth.md\nAllow: /llms.txt\nContent-Signal: search=yes, ai-input=yes, ai-train=no\nSitemap: ${marketingOrigin(c.env)}/sitemap.xml\n`, 200, { 'Content-Type': 'text/plain; charset=utf-8' }))

app.get('/api/health/ready', async (c) => {
  c.header('Cache-Control', NO_STORE)
  const [database, assets] = await Promise.allSettled([
    c.env.DB.prepare('SELECT 1').first(),
    c.env.ASSETS_BUCKET.list({ limit: 1 }),
  ])
  const checks = {
    database: database.status === 'fulfilled' ? 'ready' : 'unavailable',
    assets: assets.status === 'fulfilled' ? 'ready' : 'unavailable',
  }
  const ready = database.status === 'fulfilled' && assets.status === 'fulfilled'
  if (!ready) return c.json({ ok: false, status: 'unavailable', checks }, 503)
  return c.json({ ok: true, status: 'ready', checks })
})

app.post('/api/subscribe', async (c) => rpcHandleSubscribe({ request: c.req.raw }))

app.all('/api/auth/*', async (c) => {
  const rejected = await guardAuthRequest(c.req.raw)
  if (rejected) return rejected
  return auth.handler(c.req.raw)
})

app.route('/api/dashboard', dashboardRoutes)

app.post(
  '/api/onboarding/ensure',
  bodyLimit({ maxSize: 8 * 1024 }),
  async (c) => {
    const csrf = rejectCrossOriginBrowserPost(c.req.raw)
    if (csrf) return csrf
    const authCtx = await requireAppFromRequest(c.req.raw)
    if ('error' in authCtx) return authCtx.error
    await ensureOnboarding(authCtx.app.user)
    return c.json({ ok: true })
  },
)

app.post('/api/polar/webhook', bodyLimit({ maxSize: 256 * 1024 }), timeout(30_000), async (c) =>
  handlePolarWebhook(c.req.raw),
)

app.get('/api/export.json', async (c) => {
  const authCtx = await requireAppFromRequest(c.req.raw)
  if ('error' in authCtx) return authCtx.error
  return handleExport(authCtx.app)
})

app.post('/api/media/upload', bodyLimit({ maxSize: 12 * 1024 * 1024 }), async (c) => {
  const csrf = rejectCrossOriginBrowserPost(c.req.raw)
  if (csrf) return csrf
  const authCtx = await requireAppFromRequest(c.req.raw)
  if ('error' in authCtx) return authCtx.error
  const form = await c.req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) return c.json({ kind: 'error', code: 'upload_missing_file' })
  const altText = typeof form.get('altText') === 'string' ? String(form.get('altText')) : undefined
  return c.json(await uploadAssetForApp(authCtx.app, file, altText))
})

app.post('/api/media/delete', bodyLimit({ maxSize: 8 * 1024 }), async (c) => {
  const csrf = rejectCrossOriginBrowserPost(c.req.raw)
  if (csrf) return csrf
  const authCtx = await requireAppFromRequest(c.req.raw)
  if ('error' in authCtx) return authCtx.error
  const body = await c.req.json<{ assetId: string }>()
  return c.json(await deleteAssetForApp(authCtx.app, body.assetId))
})

app.get('/media-assets/:assetId', async (c) => serveAsset(c.req.param('assetId')))

app.all('/api/v1/*', (c) => apiV1App.fetch(c.req.raw, { requestId: c.get('requestId') }))
app.all('/mcp', (c) => handleMcpRequest(c.req.raw, c.get('requestId')))
app.route('/internal/autoseopilot', autoseopilotRoutes)

app.onError((err, c) => {
  if (err instanceof HTTPException) {
    const response = err.getResponse()
    response.headers.set('X-Request-ID', c.get('requestId'))
    return response
  }
  logUnhandledException({
    surface: 'app',
    requestId: c.get('requestId'),
    method: c.req.method,
    url: c.req.url,
    cfRay: c.req.header('cf-ray') ?? null,
    error: err,
  })
  // OAuth clients expect RFC 6749 error JSON, not the app error envelope.
  if (c.req.path.startsWith('/oauth/')) {
    return Response.json({ error: 'server_error', error_description: 'Request failed.' }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  }
  return jsonAppError(err, c.get('requestId'))
})

app.notFound((c) => {
  const path = new URL(c.req.url).pathname
  if (path.startsWith('/api/') || path.startsWith('/oauth/') || path === '/mcp' || path.startsWith('/internal/') || path.startsWith('/.well-known/')) {
    const correlationId = c.req.header('X-Correlation-Id') ?? c.get('requestId')
    if (path.startsWith('/internal/')) {
      c.header('Cache-Control', NO_STORE)
      const validCorrelationId =
        correlationId.length > 0 && correlationId.length <= 128 ? correlationId : c.get('requestId')
      c.header('X-Correlation-Id', validCorrelationId)
      return c.json(
        { error: { code: 'NOT_FOUND', message: 'Not found', correlationId: validCorrelationId } },
        404,
      )
    }
    return c.json(errorEnvelope('NOT_FOUND', 'Not found', undefined, c.get('requestId')), 404)
  }
  return c.env.ASSETS.fetch(c.req.raw)
})

export default {
  fetch(request: Request, env: Cloudflare.Env, ctx: ExecutionContext): Response | Promise<Response> {
    return runWithExecutionContext(ctx, () => app.fetch(request, env, ctx))
  },
  scheduled(controller: ScheduledController, workerEnv: Cloudflare.Env, ctx: ExecutionContext): void {
    ctx.waitUntil(runWithExecutionContext(ctx, () => runScheduledJobs(controller.cron, workerEnv)))
  },
}
