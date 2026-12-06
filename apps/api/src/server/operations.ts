import { AppError, archivePost, ConflictError, createPost, getAsset, getPost, getPostBySlug, getPostVersion, listAssets, listPostVersions, listPosts, NotFoundError, publishPost, requireScope, restorePostVersion, unarchivePost, updateAssetAltText, updatePost, ValidationError, type Actor } from "@vc/core";
import { ACCENTS, FONTS, FREE_CLOSE_MARKS, FREE_LIMIT_MESSAGES, FREE_TIER, freeCloseNotice, MEDIA, PRICING, THEME_MODES, THEME_PRESETS, THEME_RADII, THEME_WIDTHS, TEMPLATE_CHROMES, TEMPLATE_INDEXES, TEMPLATE_HEADERS, CHROME_LABELS, INDEX_LABELS, HEADER_LABELS, resolvePresetId, resolvePresentation, type Presentation } from "@vc/config";
import { createDataAccess, createD1AssetRepository, createD1PostRepository, schedulePost, unschedulePost } from "@vc/db";
import type { BillingNoticeDto, ListPostsRequest, UpdateSiteRequest, UpdateThemeRequest, UpdateVoiceRequest } from "@vc/api-contract";
import { normalizeThemeChoice } from "@vc/api-contract";
import {
  mapActivityRow,
  mapAsset,
  mapPost,
  mapPostSummary,
  mapPostVersion,
  mapPostVersionSummary,
  mapSiteRow,
} from "@vc/api-contract";
import { allowedImageMimeTypes } from "@vc/validators";
import { env } from "cloudflare:workers";
import {
  billingStatusForCore,
  getCoreBillingStatusForSite,
  resolveEffectiveEntitlementForSite,
  type ApiEffectiveEntitlement,
} from "./effective-entitlement";
import { getBilling, type BillingSnapshot } from "./billing";
import { deleteAssetTracked, uploadAsset } from "./media";
import { resolvePublishedVersionSlug, scheduleLiveArticlePurges } from "./post-live-purge";
import { captureLiveVersionForIndexNow, indexNowSubmitterFor, scheduleIndexNowSubmission } from "./indexnow";
import { assertPostImagesPublishable } from "./publishing-images";
import { assertSiteNotSuspended } from "./site-suspension";
import { getSiteAssetBaseUrl, getSitePublicBaseUrl, postPublicUrl } from "./site-public-url";
import { previewUrlForPost } from "./post-preview";
import { formatGuideForPreset } from "./format-guide";
import { getVoiceProfileForSite } from "./voice-profile";
import { RENDERER_VERSION } from "@vc/content/constants";
import { getNewsletterSettingsForApp, getSiteSettings, updateNewsletterSettingsForApp, updateSiteSettingsForApp, type SiteSettingsPayload } from "./onboarding";
import { getVoiceProfileSettings, updateVoiceProfileForApp } from "./voice-profile";
import { loadAnalyticsForApp, type AnalyticsRange } from "./analytics";
import type { Post } from "@vc/core";
import type { SeoCheckPostRequest, SeoCheckPostDto } from "@vc/api-contract";
import { createSeoReadModel } from "@vc/db";
import { seoChecks, tryParseSeoMarkdown, collectSeoLinkSlugs, renderRichContent as renderSeoContent, renderRichContentResultToHtml, validateRichContent } from "@vc/content";
import { createMathRenderer } from "@vc/content/math";

import {
  checkSubpathLocationForApp,
  getSiteLocationForApp,
  removeSubpathLocationForApp,
  setSubpathLocationForApp,
} from "./subpath-locations";
import { agentSkill, agentSkillsIndex } from "@vc/config/agent-discovery";
export { listRedirectsOp, setRedirectsOp, deleteRedirectsOp } from "./redirects";

export type OperationContext = {
  actor: Actor;
  siteId: string;
  workspaceId: string;
  tokenId: string;
};

function repository() {
  return createD1PostRepository(env.DB);
}

function appUser(ctx: OperationContext) {
  return {
    user: { id: ctx.actor.id, name: ctx.actor.name, email: "api" },
    workspaceId: ctx.workspaceId,
    siteId: ctx.siteId,
    actor: ctx.actor,
  };
}

async function siteBaseUrl(siteId: string) {
  const row = await createDataAccess(env.DB).sites.getCurrentSite(siteId);
  return row ? getSitePublicBaseUrl(siteId, row.slug) : null;
}

async function mapPostWithPreview(post: Parameters<typeof mapPost>[0], url: string | null) {
  return mapPost(post, url, await previewUrlForPost(post.siteId, post.id));
}

// Cover asset ownership: an agent-supplied coverAssetId must reference an asset
// already uploaded to THIS site, otherwise the API must reject (not silently drop).
async function assertCoverAssetOwnedBySite(siteId: string, coverAssetId: string | null | undefined) {
  if (!coverAssetId) return;
  const exists = await createDataAccess(env.DB).assets.existsForSite(siteId, coverAssetId);
  if (!exists) throw new ValidationError("That cover image is not in this blog's media library, so nothing was saved. Upload it with assets.upload or pick one from assets.list, then send its id.");
}

function decodedBase64Length(dataBase64: string) {
  const normalized = dataBase64.replace(/\s/g, "");
  const padding = normalized.endsWith("==") ? 2 : normalized.endsWith("=") ? 1 : 0;
  return Math.floor((normalized.length * 3) / 4) - padding;
}

function isAllowedMimeType(type: string): type is (typeof allowedImageMimeTypes)[number] {
  return allowedImageMimeTypes.includes(type as (typeof allowedImageMimeTypes)[number]);
}

function base64File(input: { filename: string; mimeType: string; dataBase64: string }) {
  if (!isAllowedMimeType(input.mimeType)) throw new AppError("VALIDATION_ERROR", "Unsupported image type, so nothing was uploaded. Send a JPEG, PNG, WebP or GIF.", 400);
  if (decodedBase64Length(input.dataBase64) > MEDIA.maxImageBytes) {
    throw new AppError("VALIDATION_ERROR", "The image is larger than 10 MB, so nothing was uploaded. Resize or compress it, then upload again.", 400);
  }
  try {
    const bytes = Uint8Array.from(atob(input.dataBase64), (char) => char.charCodeAt(0));
    return new File([bytes], input.filename, { type: input.mimeType });
  } catch {
    throw new AppError("VALIDATION_ERROR", "The image data is not valid base64, so nothing was uploaded. Base64-encode the file bytes and upload again.", 400);
  }
}

/**
 * The one "getting close" sentence for a free blog whose usage just reached a
 * free-plan mark (12 published posts, 80 images); undefined otherwise. Callers
 * only ask when this request added exactly one post or image, so reaching the
 * mark means this request crossed it.
 */
async function freeCloseNoticeFor(siteId: string, kind: keyof typeof FREE_CLOSE_MARKS): Promise<string | undefined> {
  // The notice is optional: a failed lookup never turns a finished publish or upload into an error.
  try {
    const usage = await createDataAccess(env.DB).sites.getFreePlanUsage(siteId);
    return usage[kind] === FREE_CLOSE_MARKS[kind] ? freeCloseNotice(kind) : undefined;
  } catch (error) {
    console.warn(`free plan notice skipped (${error instanceof Error ? error.message : String(error)})`);
    return undefined;
  }
}

/** Free-plan notices are for free hosted blogs only, never Pro, self-hosted or AutoSEOPilot-managed ones. */
function getsFreeNotices(entitlement: ApiEffectiveEntitlement): boolean {
  return entitlement.access === "hosted_free" && entitlement.managedSponsorship.status === null;
}

const BILLING_NOTICE_ACTION = "Update the payment method in the dashboard: Settings > Billing";

/**
 * Owner-relayable notice for a failed payment; self-hosted getBilling is always active, so never noticed.
 * paidFeaturesUntil is the latest known paid-through instant across the still-active Polar grace window
 * and a finite managed sponsorship; null when no date is guaranteed (grace over/unknown, or an
 * indefinite sponsorship that keeps paid features independently of Polar).
 */
function billingNoticeFor(billing: BillingSnapshot, entitlement: ApiEffectiveEntitlement, nowMs: number): BillingNoticeDto | null {
  if (billing.status !== "past_due") return null;
  const graceEndsAt = billing.graceEndsAt !== null && billing.graceEndsAt > nowMs ? billing.graceEndsAt : null;
  const sponsorship = entitlement.managedSponsorship;
  let paidUntilMs = graceEndsAt;
  if (sponsorship.active) {
    paidUntilMs = sponsorship.expiresAt === null ? null : Math.max(sponsorship.expiresAt * 1000, graceEndsAt ?? 0);
  }
  return {
    kind: "payment_failed",
    paidFeaturesUntil: paidUntilMs === null ? null : new Date(paidUntilMs).toISOString(),
    action: BILLING_NOTICE_ACTION,
  };
}

/** `indexNow: 'caller'`: also return the IndexNow key, only for an integration that submits itself; other reads never print it. */
export async function getSiteOp(ctx: OperationContext, options: { indexNow?: 'caller' } = {}) {
  requireScope(ctx.actor, "sites:read");
  const nowMs = Date.now();
  const [row, voiceProfile, form, billing, entitlement] = await Promise.all([
    createDataAccess(env.DB).sites.getCurrentSite(ctx.siteId),
    getVoiceProfileForSite(ctx.siteId),
    getNewsletterSettingsForApp(appUser(ctx)),
    getBilling(ctx.workspaceId),
    resolveEffectiveEntitlementForSite(ctx.siteId, { now: nowMs / 1000 }),
  ]);
  const [url, assetUrl] = row
    ? await Promise.all([getSitePublicBaseUrl(ctx.siteId, row.slug), getSiteAssetBaseUrl(ctx.siteId, row.slug)])
    : [null, null];
  const site = mapSiteRow(row, url, voiceProfile, assetUrl);
  if (!site) return site;
  const billingNotice = billingNoticeFor(billing, entitlement, nowMs);
  return { ...site, signupForm: { enabled: form.enabled, heading: form.heading,
    description: form.subtext, button: form.buttonLabel, externalForm: form.externalForm },
    ...(options.indexNow === 'caller' ? { indexNow: await indexNowSubmitterFor(ctx.siteId, url) } : {}),
    ...(billingNotice ? { billingNotice } : {}) };
}

function mutationResult(result: { kind: 'ok' | 'error'; code: string }) {
  if (result.kind === 'ok') return;
  if (result.code === 'settings_conflict') throw new ConflictError('Site settings changed. Read the current site and retry with its updatedAt.');
  if (result.code === 'site_not_found') throw new NotFoundError('Site not found');
  if (result.code === 'owner_required') throw new AppError('FORBIDDEN', 'Manage access required', 403);
  throw new ValidationError(result.code);
}

export async function updateSiteOp(ctx: OperationContext, input: UpdateSiteRequest) {
  requireScope(ctx.actor, 'site:write');
  mutationResult(await updateSiteSettingsForApp(appUser(ctx), input));
  const [row, voiceProfile, settings] = await Promise.all([
    createDataAccess(env.DB).sites.getCurrentSite(ctx.siteId), getVoiceProfileForSite(ctx.siteId), getSiteSettings(appUser(ctx)),
  ]);
  if (!row) throw new NotFoundError('Site not found');
  const [url, assetUrl] = await Promise.all([getSitePublicBaseUrl(ctx.siteId, row.slug), getSiteAssetBaseUrl(ctx.siteId, row.slug)]);
  const site = mapSiteRow(row, url, voiceProfile, assetUrl);
  if (!site) throw new NotFoundError('Site not found');
  const { newsletterSettings: _newsletterSettings, ...publicSettings } = settings;
  return { ...site, settings: publicSettings };
}

type ThemeLook = Pick<SiteSettingsPayload, 'theme' | 'themeAccent' | 'themeFont' | 'themeRadius' | 'themeWidth' | 'themeChrome' | 'themeIndex' | 'themeHeader' | 'themeMode'>;

function rawLook(row: NonNullable<Awaited<ReturnType<ReturnType<typeof createDataAccess>['sites']['getSiteSettings']>>>) : ThemeLook {
  return { theme: row.theme ?? 'minimal', themeAccent: row.themeAccent, themeFont: row.themeFont,
    themeRadius: row.themeRadius, themeWidth: row.themeWidth, themeChrome: row.themeChrome, themeIndex: row.themeIndex, themeHeader: row.themeHeader, themeMode: row.themeMode };
}

async function previousLook(siteId: string) {
  return env.DB.prepare('SELECT look_json AS lookJson, saved_at AS savedAt FROM site_theme_previous_look WHERE site_id = ?')
    .bind(siteId).first<{ lookJson: string; savedAt: number }>();
}

export async function getThemeOp(ctx: OperationContext) {
  requireScope(ctx.actor, 'site:write');
  const app = appUser(ctx);
  const [site, saved] = await Promise.all([getSiteSettings(app), previousLook(ctx.siteId)]);
  const options = {
    templates: Object.entries(THEME_PRESETS).map(([id, value]) => ({ id, name: value.name })),
    accents: ACCENTS.map(({ id, name }) => ({ id, name })), fonts: FONTS.map(({ id, name }) => ({ id, name })),
    radii: THEME_RADII.map((id) => ({ id, name: ({ none: 'Square', sm: 'Soft', md: 'Round', lg: 'Rounder' })[id] })),
    widths: THEME_WIDTHS.map((id) => ({ id, name: ({ narrow: 'Narrow', normal: 'Normal', wide: 'Wide' })[id] })),
    chromes: TEMPLATE_CHROMES.map((id) => ({ id, name: CHROME_LABELS[id] })),
    indexes: TEMPLATE_INDEXES.map((id) => ({ id, name: INDEX_LABELS[id] })),
    headers: TEMPLATE_HEADERS.map((id) => ({ id, name: HEADER_LABELS[id] })),
    modes: THEME_MODES.map((id) => ({ id, name: ({ light: 'Light', dark: 'Dark', system: 'System' })[id] })),
  };
  return { template: site.theme, accent: site.themeAccent, font: site.themeFont, radius: site.themeRadius,
    width: site.themeWidth, chrome: site.themeChrome, index: site.themeIndex, header: site.themeHeader, mode: site.themeMode, updatedAt: site.updatedAt,
    url: await siteBaseUrl(ctx.siteId), canRevert: saved?.savedAt === site.updatedAt, options };
}

export async function updateThemeOp(ctx: OperationContext, input: UpdateThemeRequest) {
  requireScope(ctx.actor, 'site:write');
  const current = await createDataAccess(env.DB).sites.getSiteSettings(ctx.siteId);
  if (!current) throw new NotFoundError('Site not found');
  if (current.updatedAt !== input.expectedUpdatedAt) {
    throw new ConflictError('Site settings changed since your read. Call sites.theme.get and retry with its updatedAt.');
  }
  input = { ...input, template: normalizeThemeChoice('template', input.template), font: normalizeThemeChoice('font', input.font) };
  const change: SiteSettingsPayload = { expectedUpdatedAt: input.expectedUpdatedAt };
  if (input.template !== undefined) {
    change.theme = input.template;
    if (input.keepLook) {
      const resolved = await getSiteSettings(appUser(ctx));
      Object.assign(change, { themeAccent: resolved.themeAccent, themeFont: resolved.themeFont,
        themeRadius: resolved.themeRadius, themeWidth: resolved.themeWidth, themeChrome: null, themeIndex: null, themeHeader: null, themeMode: resolved.themeMode });
    } else {
      const defaults = THEME_PRESETS[resolvePresetId(input.template)].template.defaults;
      Object.assign(change, { themeAccent: defaults.accent, themeFont: defaults.font,
        themeRadius: defaults.radius, themeWidth: defaults.width, themeChrome: null, themeIndex: null, themeHeader: null, themeMode: defaults.mode });
    }
  }
  if (input.accent !== undefined) change.themeAccent = input.accent;
  if (input.font !== undefined) change.themeFont = input.font;
  if (input.radius !== undefined) change.themeRadius = input.radius;
  if (input.width !== undefined) change.themeWidth = input.width;
  if (input.chrome !== undefined) change.themeChrome = input.chrome;
  if (input.index !== undefined) change.themeIndex = input.index;
  if (input.header !== undefined) change.themeHeader = input.header;
  if (input.mode !== undefined) change.themeMode = input.mode;
  mutationResult(await updateSiteSettingsForApp(appUser(ctx), change, { previousLookJson: JSON.stringify(rawLook(current)) }));
  return getThemeOp(ctx);
}

export async function revertThemeOp(ctx: OperationContext, input: { expectedUpdatedAt: number }) {
  requireScope(ctx.actor, 'site:write');
  const saved = await previousLook(ctx.siteId);
  if (!saved || saved.savedAt !== input.expectedUpdatedAt) throw new ConflictError('No revert is available for this revision. Call sites.theme.get; only retry when canRevert is true, using its updatedAt.');
  const look = JSON.parse(saved.lookJson) as ThemeLook;
  mutationResult(await updateSiteSettingsForApp(appUser(ctx), { ...look, expectedUpdatedAt: input.expectedUpdatedAt }));
  await env.DB.prepare('DELETE FROM site_theme_previous_look WHERE site_id = ? AND saved_at = ?')
    .bind(ctx.siteId, saved.savedAt).run();
  return getThemeOp(ctx);
}

export async function updateVoiceOp(ctx: OperationContext, input: UpdateVoiceRequest) {
  requireScope(ctx.actor, 'site:write');
  mutationResult(await updateVoiceProfileForApp(appUser(ctx), { audience: input.audience, voiceSummary: input.tone,
    preferRules: input.doRules, avoidRules: input.dontRules, representativePostIds: input.representativePostIds },
    { expectedUpdatedAt: input.expectedUpdatedAt }));
  return getVoiceProfileSettings(appUser(ctx));
}

export async function updateSignupFormOp(ctx: OperationContext, input: { expectedUpdatedAt: number; enabled?: boolean; heading?: string; description?: string; button?: string; externalForm?: { action: string; emailField: string } | null }) {
  requireScope(ctx.actor, 'site:write');
  mutationResult(await updateNewsletterSettingsForApp(appUser(ctx), {
    ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
    ...(input.heading === undefined ? {} : { heading: input.heading }),
    ...(input.description === undefined ? {} : { subtext: input.description }),
    ...(input.button === undefined ? {} : { buttonLabel: input.button }),
    ...(input.externalForm === undefined ? {} : { externalForm: input.externalForm }),
  }, { expectedUpdatedAt: input.expectedUpdatedAt }));
  const updated = await getNewsletterSettingsForApp(appUser(ctx));
  // Echo the new revision so a follow-up edit doesn't need another sites.get.
  const site = await createDataAccess(env.DB).sites.getSiteSettings(ctx.siteId);
  return { enabled: updated.enabled, heading: updated.heading, description: updated.subtext, button: updated.buttonLabel, externalForm: updated.externalForm,
    updatedAt: site?.updatedAt ?? input.expectedUpdatedAt };
}

export async function listTagsOp(ctx: OperationContext) {
  requireScope(ctx.actor, 'site:write');
  const rows = await env.DB.prepare(`SELECT json_each.value AS name, COUNT(DISTINCT posts.id) AS postCount
    FROM posts, json_each(posts.tags_json) WHERE posts.site_id = ? AND posts.status != 'archived'
    GROUP BY json_each.value ORDER BY postCount DESC, name COLLATE NOCASE`).bind(ctx.siteId)
    .all<{ name: string; postCount: number }>();
  return rows.results;
}

// Location results carry FORM_STATUS-style codes; map them to the AppError
// family REST/MCP already translate (billing, owner, conflicts, validation).
function locationMutationResult<T extends { ok: boolean; code?: string }>(result: T): asserts result is Extract<T, { ok: true }> {
  if (result.ok) return;
  if (result.code === 'owner_required') throw new AppError('FORBIDDEN', 'Owner access required', 403);
  if (result.code === 'subpath_paid_plan') throw new AppError('BILLING_REQUIRED', FREE_LIMIT_MESSAGES.subpath, 402);
  if (result.code === 'domain_conflict') throw new ConflictError('That domain is already connected to another blog.');
  if (result.code === 'not_found') throw new NotFoundError('No subpath location is set up for this blog.');
  throw new ValidationError('That location is not valid. Use https://customer.com/blog — no platform or app host.');
}

export async function getSiteLocationOp(ctx: OperationContext) {
  requireScope(ctx.actor, 'sites:read');
  const location = await getSiteLocationForApp(appUser(ctx));
  if (!location) throw new NotFoundError('Site not found');
  return location;
}

export async function setSubpathLocationOp(ctx: OperationContext, input: { url: string }) {
  requireScope(ctx.actor, 'site:write');
  const result = await setSubpathLocationForApp(appUser(ctx), input.url);
  locationMutationResult(result);
  return result.location;
}

export async function checkSiteLocationOp(ctx: OperationContext) {
  requireScope(ctx.actor, 'site:write');
  const result = await checkSubpathLocationForApp(appUser(ctx));
  locationMutationResult(result);
  return { check: result.check, location: result.location };
}

export async function removeSiteLocationOp(ctx: OperationContext) {
  requireScope(ctx.actor, 'site:write');
  const result = await removeSubpathLocationForApp(appUser(ctx));
  locationMutationResult(result);
  return result.location;
}

export async function getAnalyticsOp(ctx: OperationContext, input: { range: string; postId?: string }) {
  requireScope(ctx.actor, 'analytics:read');
  const range = input.range === 'all' ? 'all' : Number(input.range) as AnalyticsRange;
  const result = await loadAnalyticsForApp(appUser(ctx), range, { postId: input.postId });
  if (result.status === 'locked') throw new AppError('ANALYTICS_PAID_PLAN', `Per-post analytics are not on the free plan, which reads site totals for the last ${FREE_TIER.analyticsDays} days: call again without postId.`, 402);
  return result;
}

// Skills are public (also served at /.well-known/agent-skills/), so any valid
// key may read them; no scope check. URLs point at this app host's copy.
export async function listSkillsOp() {
  const index = await agentSkillsIndex(String(env.APP_URL).replace(/\/$/, ""));
  return { skills: index.skills.map(({ name, description, url, digest }) => ({ name, description, url, digest })) };
}

export async function getSkillOp(input: { name: string }) {
  const skill = await agentSkill(String(env.APP_URL).replace(/\/$/, ""), input.name);
  if (!skill) throw new NotFoundError(`No skill named ${input.name}. Call skills.list for the available names.`);
  const { name, description, url, digest, content } = skill;
  return { name, description, url, digest, content };
}

export async function listPostsOp(ctx: OperationContext, input: ListPostsRequest) {
  const rows = await listPosts(repository(), ctx.actor, { siteId: ctx.siteId, ...input });
  const base = rows.length ? await siteBaseUrl(ctx.siteId) : null;
  return rows.map((post) => mapPostSummary(post, postPublicUrl(base, post)));
}

export async function searchPostsOp(
  ctx: OperationContext,
  input: { search: string; limit?: number; offset?: number },
) {
  const rows = await listPosts(repository(), ctx.actor, {
    siteId: ctx.siteId,
    search: input.search,
    limit: input.limit,
    offset: input.offset,
  });
  const base = rows.length ? await siteBaseUrl(ctx.siteId) : null;
  return rows.map((post) => mapPostSummary(post, postPublicUrl(base, post)));
}

export async function getPostOp(ctx: OperationContext, input: { postId: string }) {
  const post = await getPost(repository(), ctx.actor, ctx.siteId, input.postId);
  const base = post.status === "published" ? await siteBaseUrl(ctx.siteId) : null;
  return mapPostWithPreview(post, postPublicUrl(base, post));
}

export async function getPostBySlugOp(ctx: OperationContext, input: { slug: string }) {
  const post = await getPostBySlug(repository(), ctx.actor, ctx.siteId, input.slug);
  const base = post.status === "published" ? await siteBaseUrl(ctx.siteId) : null;
  return mapPostWithPreview(post, postPublicUrl(base, post));
}

export async function createPostOp(
  ctx: OperationContext,
  input: {
    title: string;
    slug: string;
    excerpt?: string;
    contentMarkdown: string;
    coverAssetId?: string | null;
    canonicalUrl?: string | null;
    seoTitle?: string;
    seoDescription?: string;
    tags?: string[];
    presentation?: Presentation | null;
  },
) {
  await assertCoverAssetOwnedBySite(ctx.siteId, input.coverAssetId);
  return mapPostWithPreview(
    await createPost(repository(), ctx.actor, {
      siteId: ctx.siteId,
      title: input.title,
      slug: input.slug,
      excerpt: input.excerpt,
      contentMarkdown: input.contentMarkdown,
      coverAssetId: input.coverAssetId,
      canonicalUrl: input.canonicalUrl,
      seoTitle: input.seoTitle,
      seoDescription: input.seoDescription,
      tags: input.tags,
      presentation: input.presentation,
    }, await getCoreBillingStatusForSite(ctx.siteId)),
    null,
  );
}

export async function updatePostOp(
  ctx: OperationContext,
  input: {
    postId: string;
    expectedVersionNumber: number;
    title?: string;
    slug?: string;
    excerpt?: string;
    contentMarkdown?: string;
    coverAssetId?: string | null;
    canonicalUrl?: string | null;
    seoTitle?: string;
    seoDescription?: string;
    tags?: string[];
    presentation?: Presentation | null;
  },
) {
  await assertCoverAssetOwnedBySite(ctx.siteId, input.coverAssetId);
  const { post } = await updatePost(repository(), ctx.actor, {
      siteId: ctx.siteId,
      postId: input.postId,
      expectedVersionNumber: input.expectedVersionNumber,
      title: input.title,
      slug: input.slug,
      excerpt: input.excerpt,
      contentMarkdown: input.contentMarkdown,
      coverAssetId: input.coverAssetId,
      canonicalUrl: input.canonicalUrl,
      seoTitle: input.seoTitle,
      seoDescription: input.seoDescription,
      tags: input.tags,
      presentation: input.presentation,
  });
  // Draft edits on a live post do not change the public projection; no purge here.
  const base = post.status === "published" ? await siteBaseUrl(ctx.siteId) : null;
  return mapPostWithPreview(post, postPublicUrl(base, post));
}

/** `indexNow: 'caller'`: the caller submits the post's URLs to IndexNow itself, so this publish sends nothing. */
export async function publishPostOp(
  ctx: OperationContext,
  input: { postId: string; expectedVersionNumber: number; originalPublishedAt?: number },
  options: { indexNow?: 'caller' } = {},
) {
  requireScope(ctx.actor, 'posts:publish');
  await assertSiteNotSuspended(ctx.siteId);
  await assertPostImagesPublishable(ctx.siteId, input.postId);
  const previousLiveSlug = await resolvePublishedVersionSlug(repository(), ctx.siteId, input.postId);
  const previousLive = options.indexNow === 'caller' ? null : await captureLiveVersionForIndexNow(ctx.siteId, input.postId);
  const entitlement = await resolveEffectiveEntitlementForSite(ctx.siteId);
  // Free blogs only: was the post already live? Republishing adds no post.
  const free = getsFreeNotices(entitlement);
  const wasLive = free && (await repository().getPost(ctx.siteId, input.postId))?.status === "published";
  const published = await publishPost(repository(), ctx.actor, {
    siteId: ctx.siteId,
    postId: input.postId,
    expectedVersionNumber: input.expectedVersionNumber,
    originalPublishedAt: input.originalPublishedAt,
    billingStatus: billingStatusForCore(entitlement),
  });
  const siteSlug = await createDataAccess(env.DB).sites.getSiteSlug(ctx.siteId);
  if (siteSlug) scheduleLiveArticlePurges(ctx.siteId, siteSlug, previousLiveSlug, published.slug);
  scheduleIndexNowSubmission(ctx.siteId, input.postId, previousLive);
  const base = siteSlug ? await getSitePublicBaseUrl(ctx.siteId, siteSlug) : null;
  const planNotice = free && !wasLive ? await freeCloseNoticeFor(ctx.siteId, "publishedPosts") : undefined;
  return { ...(await mapPostWithPreview(published, postPublicUrl(base, published))), ...(planNotice ? { planNotice } : {}) };
}

export async function schedulePostOp(ctx: OperationContext, input: { postId: string; versionNumber: number; publishAt: number }) {
  requireScope(ctx.actor, 'posts:publish');
  await assertSiteNotSuspended(ctx.siteId);
  const now = Math.floor(Date.now() / 1000);
  if (!Number.isInteger(input.publishAt) || input.publishAt <= now) throw new ValidationError('publishAt must be a future Unix timestamp in seconds. Confirm a new UTC time with the owner before rescheduling.');
  const post = await repository().getPost(ctx.siteId, input.postId);
  if (!post) throw new NotFoundError('Post not found');
  if (post.status === 'archived') throw new ValidationError('Post is archived. If the owner intends to restore it, call posts.unarchive, inspect the draft, then obtain approval for a saved version and future time.');
  if (post.scheduledPublish?.status === 'processing') throw new AppError('CONFLICT', 'This post is going live on its schedule right now, so this request did nothing. Wait a minute, then call posts.get to see the result.', 409);
  const saved = await schedulePost(env.DB, ctx.siteId, input.postId, input.versionNumber, input.publishAt, ctx.actor, now);
  if (!saved) {
    const current = await repository().getPost(ctx.siteId, input.postId);
    if (current?.scheduledPublish?.status === 'processing') throw new AppError('CONFLICT', 'This post is going live on its schedule right now, so this request did nothing. Wait a minute, then call posts.get to see the result.', 409);
    throw new ValidationError('This post has no saved version with that number. Call posts.versions.list and use one of its versionNumbers.');
  }
  const updated = await repository().getPost(ctx.siteId, input.postId);
  if (!updated) throw new NotFoundError('Post not found');
  const base = updated.status === 'published' ? await siteBaseUrl(ctx.siteId) : null;
  return mapPostWithPreview(updated, postPublicUrl(base, updated));
}

export async function unschedulePostOp(ctx: OperationContext, input: { postId: string }) {
  requireScope(ctx.actor, 'posts:publish');
  const post = await repository().getPost(ctx.siteId, input.postId);
  if (!post) throw new NotFoundError('Post not found');
  if (post.scheduledPublish?.status === 'processing') throw new AppError('CONFLICT', 'Already publishing', 409);
  const canceled = await unschedulePost(env.DB, ctx.siteId, input.postId);
  if (!canceled) {
    const current = await repository().getPost(ctx.siteId, input.postId);
    if (current?.scheduledPublish?.status === 'processing') throw new AppError('CONFLICT', 'Already publishing', 409);
  }
  const updated = await repository().getPost(ctx.siteId, input.postId);
  if (!updated) throw new NotFoundError('Post not found');
  const base = updated.status === 'published' ? await siteBaseUrl(ctx.siteId) : null;
  return mapPostWithPreview(updated, postPublicUrl(base, updated));
}

export async function rotatePostPreviewOp(ctx: OperationContext, input: { postId: string }) {
  requireScope(ctx.actor, 'posts:update');
  const post = await repository().getPost(ctx.siteId, input.postId);
  if (!post) throw new NotFoundError('Post not found');
  const previewUrl = await previewUrlForPost(ctx.siteId, input.postId, true);
  const base = post.status === 'published' ? await siteBaseUrl(ctx.siteId) : null;
  return mapPost(post, postPublicUrl(base, post), previewUrl);
}

export async function archivePostOp(ctx: OperationContext, input: { postId: string; expectedVersionNumber?: number }) {
  const previousLiveSlug = await resolvePublishedVersionSlug(repository(), ctx.siteId, input.postId);
  const previousLive = await captureLiveVersionForIndexNow(ctx.siteId, input.postId);
  const archived = await archivePost(repository(), ctx.actor, {
    siteId: ctx.siteId,
    postId: input.postId,
    expectedVersionNumber: input.expectedVersionNumber,
  });
  const siteSlug = await createDataAccess(env.DB).sites.getSiteSlug(ctx.siteId);
  if (siteSlug) scheduleLiveArticlePurges(ctx.siteId, siteSlug, previousLiveSlug, archived.slug);
  scheduleIndexNowSubmission(ctx.siteId, input.postId, previousLive);
  return mapPost(archived, null);
}

export async function unarchivePostOp(ctx: OperationContext, input: { postId: string }) {
  const post = await unarchivePost(repository(), ctx.actor, { siteId: ctx.siteId, postId: input.postId, billingStatus: await getCoreBillingStatusForSite(ctx.siteId) });
  return mapPost(post, null);
}

export async function uploadAssetOp(
  ctx: OperationContext,
  input: { filename: string; mimeType: string; dataBase64: string; altText?: string },
) {
  const asset = await uploadAsset(appUser(ctx), base64File(input), input.altText);
  let planNotice: string | undefined;
  try {
    if (getsFreeNotices(await resolveEffectiveEntitlementForSite(ctx.siteId))) planNotice = await freeCloseNoticeFor(ctx.siteId, "images");
  } catch (error) {
    console.warn(`free plan notice skipped (${error instanceof Error ? error.message : String(error)})`);
  }
  return { ...mapAsset(asset, `/media-assets/${asset.id}`), ...(planNotice ? { planNotice } : {}) };
}

function assetRepository() {
  return createD1AssetRepository(env.DB);
}

export async function listAssetsOp(ctx: OperationContext) {
  const assets = await listAssets(assetRepository(), ctx.actor, ctx.siteId);
  return assets.map((a) => mapAsset(a, `/media-assets/${a.id}`));
}

export async function getAssetOp(ctx: OperationContext, input: { assetId: string }) {
  const a = await getAsset(assetRepository(), ctx.actor, ctx.siteId, input.assetId);
  return mapAsset(a, `/media-assets/${a.id}`);
}

export async function updateAssetOp(ctx: OperationContext, input: { assetId: string; altText: string }) {
  const asset = await updateAssetAltText(assetRepository(), ctx.actor, ctx.siteId, input.assetId, input.altText);
  return mapAsset(asset, `/media-assets/${asset.id}`);
}

export async function deleteAssetOp(ctx: OperationContext, input: { assetId: string }) {
  const a = await deleteAssetTracked(appUser(ctx), input.assetId);
  return mapAsset(a, `/media-assets/${a.id}`);
}

export async function listActivityOp(ctx: OperationContext, input: { limit?: number; offset?: number }) {
  requireScope(ctx.actor, "activity:read");
  const rows = await createDataAccess(env.DB).activity.listBySite(
    ctx.siteId,
    Math.min(Math.max(input.limit ?? 20, 1), 50),
    Math.max(input.offset ?? 0, 0),
  );
  return rows.map(mapActivityRow);
}

export async function listPostVersionsOp(ctx: OperationContext, input: { postId: string }) {
  const versions = await listPostVersions(repository(), ctx.actor, { siteId: ctx.siteId, postId: input.postId });
  return versions.map(mapPostVersionSummary);
}

export async function getPostVersionOp(ctx: OperationContext, input: { postId: string; versionNumber: number }) {
  return mapPostVersion(await getPostVersion(repository(), ctx.actor, { siteId: ctx.siteId, postId: input.postId, versionNumber: input.versionNumber }));
}

export async function restorePostVersionOp(ctx: OperationContext, input: { postId: string; versionNumber: number; expectedVersionNumber: number }) {
  const post = await restorePostVersion(repository(), ctx.actor, {
    siteId: ctx.siteId,
    postId: input.postId,
    versionNumber: input.versionNumber,
    expectedVersionNumber: input.expectedVersionNumber,
  });
  const base = post.status === "published" ? await siteBaseUrl(ctx.siteId) : null;
  return mapPost(post, postPublicUrl(base, post));
}

export async function getFormatGuideOp(ctx: OperationContext, _input: { presetId?: string }) {
  requireScope(ctx.actor, "posts:read");
  const theme = await createDataAccess(env.DB).sites.getSiteTheme(ctx.siteId);
  const presetId = resolvePresetId(_input.presetId ?? theme);
  return formatGuideForPreset(presetId);
}

function escapePreviewText(value: string): string {
  return value.replace(/[&<>"']/g, (char) => {
    const escaped: Record<string, string> = {
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    };
    return escaped[char] ?? char;
  });
}

function renderPresentedPreviewHtml(
  contentHtml: string,
  outline: Array<{ depth: number; text: string; id: string }>,
  presentation: { layout: string; toc: boolean },
): string {
  const hasPageToc = presentation.toc && outline.length >= 3;
  const tocItems = outline
    .map(
      (entry) =>
        `<li data-vc-toc-depth="${entry.depth}"><a href="#${escapePreviewText(entry.id)}">${escapePreviewText(entry.text)}</a></li>`,
    )
    .join("");
  const compactToc = hasPageToc
    ? `<details data-vc-page-toc><summary>On this page</summary><ul>${tocItems}</ul></details>`
    : "";
  const railToc = hasPageToc
    ? `<nav data-vc-page-toc-rail aria-label="On this page"><p>On this page</p><ul>${tocItems}</ul></nav>`
    : "";
  return `<article data-vc-layout="${escapePreviewText(presentation.layout)}">${compactToc}<div data-vc-article-body>${contentHtml}${railToc}</div></article>`;
}

async function deterministicPostSeo(
  siteId: string,
  post: Pick<Post, "id" | "title" | "slug" | "seoTitle" | "seoDescription" | "excerpt" | "canonicalUrl" | "coverAssetId"> | null,
  contentMarkdown: string,
  renderWarnings: readonly string[],
  focusKeyword?: string,
) {
  // The SEO pass can never fail the request: an unparseable or too-deep body
  // yields no findings (the render fallback already warned), and any
  // unexpected error logs a warning and degrades to an empty list.
  try {
    const tree = tryParseSeoMarkdown(contentMarkdown);
    const site = await createDataAccess(env.DB).sites.getCurrentSite(siteId);
    if (!tree) return [];
    const [entitlement, primaryBaseUrl] = await Promise.all([
      resolveEffectiveEntitlementForSite(siteId),
      site ? getSitePublicBaseUrl(siteId, site.slug) : Promise.resolve(null),
    ]);
    const reads = createSeoReadModel(env.DB);
    const [publishedSlugs, otherPosts] = await Promise.all([
      reads.getPublishedSlugs(siteId, collectSeoLinkSlugs(tree, primaryBaseUrl)),
      // Without saved metadata the duplicate inputs don't exist; skip the read.
      post ? reads.listPublishedSeoFields(siteId, post.id) : Promise.resolve([]),
    ]);
    return seoChecks({
      title: post?.title ?? "",
      slug: post?.slug ?? "",
      seoTitle: post?.seoTitle,
      seoDescription: post?.seoDescription,
      excerpt: post?.excerpt,
      canonicalUrl: post?.canonicalUrl,
      coverAssetId: post?.coverAssetId,
      tree,
      // Same rule as the public worker: every plan is indexable; only a paused blog is not.
      site: { indexable: !entitlement.servingPaused, primaryBaseUrl },
      publishedSlugs,
      otherPosts,
      metadataKnown: post !== null,
      renderWarnings,
      focusKeyword,
    });
  } catch (error) {
    console.warn(`posts.preview SEO checks failed; returning no findings (${error instanceof Error ? error.message : String(error)})`);
    return [];
  }
}

export async function seoCheckPostOp(ctx: OperationContext, input: SeoCheckPostRequest): Promise<SeoCheckPostDto> {
  const post = await getPost(repository(), ctx.actor, ctx.siteId, input.postId);
  const rendered = renderSeoContent(post.contentMarkdown);
  const findings = await deterministicPostSeo(ctx.siteId, post, post.contentMarkdown, rendered.warnings, input.focusKeyword);
  return { versionNumber: post.currentVersionNumber, findings };
}
export async function previewPostOp(
  ctx: OperationContext,
  input: { contentMarkdown?: string; postId?: string; presetId?: string; presentation?: Presentation | null },
) {
  requireScope(ctx.actor, "posts:read");
  if (input.postId !== undefined && input.contentMarkdown !== undefined) throw new ValidationError('Send either postId or contentMarkdown, not both.');
  const saved = input.postId ? await getPost(repository(), ctx.actor, ctx.siteId, input.postId) : null;
  const contentMarkdown = saved?.contentMarkdown ?? input.contentMarkdown;
  if (contentMarkdown === undefined) throw new ValidationError('postId or contentMarkdown is required');
  const requestedPresentation = saved?.presentation ?? input.presentation;
  let resolvedPresetId: string;
  if (input.presetId) {
    resolvedPresetId = resolvePresetId(input.presetId);
  } else {
    const theme = await createDataAccess(env.DB).sites.getSiteTheme(ctx.siteId);
    resolvedPresetId = resolvePresetId(theme);
  }

  const renderResult = renderSeoContent(contentMarkdown, {
    presetId: resolvedPresetId,
    math: createMathRenderer(),
  });
  const { outline, warnings: renderWarnings } = renderResult;
  const r = resolvePresentation(resolvedPresetId, requestedPresentation);
  const validateWarnings = validateRichContent(contentMarkdown, { renderWarnings, hasPageToc: r.resolved.toc });

  // Duplicate-TOC warning: page-level TOC block AND [[toc]] marker both present
  const dupTocWarnings: string[] =
    r.resolved.toc && /\[\[toc\]\]/.test(contentMarkdown)
      ? ["[[toc]] marker found in content but presentation.toc is true - the page-level TOC block already covers this; remove [[toc]] from content to avoid a duplicate"]
      : [];

  const contentHtml = renderRichContentResultToHtml(renderResult, { presetId: resolvedPresetId });

  const warnings = [...new Set([...renderWarnings, ...validateWarnings, ...dupTocWarnings])];
  const seo = await deterministicPostSeo(ctx.siteId, saved, contentMarkdown, renderWarnings);

  return {
    previewUrl: input.postId ? await previewUrlForPost(ctx.siteId, input.postId) : null,
    html: renderPresentedPreviewHtml(contentHtml, outline, r.resolved),
    outline,
    warnings,
    seo,
    rendererVersion: RENDERER_VERSION,
    requestedPresentation: r.requested,
    resolvedPresentation: r.resolved,
    presentationWarnings: r.warnings,
  };
}
