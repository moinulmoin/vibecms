import { z } from "zod";
import { PRESENTATION_LAYOUTS } from "@vc/config";

const presentationSchema = z
  .object({ layout: z.enum(PRESENTATION_LAYOUTS).optional(), toc: z.boolean().optional() })
  .strict()
  .nullable();

export const postStatusSchema = z.enum(["draft", "published", "archived"]);

export const voiceGuidelineSourceDtoSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("explicit") }).strict(),
  z.object({
    kind: z.literal("approved_edit"),
    postId: z.string(),
    versionNumber: z.number().int().positive(),
  }).strict(),
]);

export const voiceGuidelineDtoSchema = z.object({
  kind: z.enum(["prefer", "avoid"]),
  text: z.string(),
  source: voiceGuidelineSourceDtoSchema,
});

export const siteVoiceProfileDtoSchema = z.object({
  configured: z.boolean(),
  audience: z.string().nullable(),
  voiceSummary: z.string().nullable(),
  guidelines: z.array(voiceGuidelineDtoSchema),
  representativePosts: z.array(z.object({
    id: z.string(),
    title: z.string(),
    slug: z.string(),
    updatedAt: z.number(),
  })),
  warnings: z.array(z.string()),
  updatedByName: z.string().nullable(),
  createdAt: z.number().nullable(),
  updatedAt: z.number().nullable(),
  revision: z.number().int().nonnegative(),
});

export const siteDtoSchema = z.object({
  id: z.string(),
  name: z.string(),
  slug: z.string(),
  description: z.string().nullable(),
  url: z.string().nullable(),
  logoUrl: z.string().nullable(),
  faviconUrl: z.string().nullable(),
  navLinks: z.array(z.object({ label: z.string().max(40), url: z.string() })).max(6),
  socialLinks: z.array(z.object({ kind: z.enum(["x", "github", "linkedin", "bluesky", "mastodon", "youtube", "instagram", "website", "email"]), url: z.string() })).max(8),
  /** Owner-collected writing samples; agents offer to build the voice profile from them when unconfigured. */
  voiceSeedUrls: z.array(z.string()),
  voiceProfile: siteVoiceProfileDtoSchema,
  signupForm: z.object({ enabled: z.boolean(), heading: z.string(), description: z.string(), button: z.string(), externalForm: z.object({ action: z.string(), emailField: z.string() }).nullable() }).optional(),
  /** Blog template (preset) id: minimal, editorial, technical (Notebook), or product (Magazine). */
  template: z.string(),
  /**
   * Public byline. `name` is the owner's public name (or the site name) and is
   * never an email. With `agentCredit`, agent-written posts read
   * "Written with an agent · Reviewed by {name}".
   */
  byline: z.object({
    name: z.string(),
    agentCredit: z.boolean(),
  }),
  createdAt: z.number(),
  updatedAt: z.number(),
});

export const siteSettingsDtoSchema = z.object({
  name: z.string(), description: z.string(), defaultSeoTitle: z.string(),
  defaultSeoDescription: z.string(), defaultSocialAssetId: z.string().nullable(),
  logoAssetId: z.string().nullable(), faviconAssetId: z.string().nullable(),
  navLinks: siteDtoSchema.shape.navLinks, socialLinks: siteDtoSchema.shape.socialLinks,
  theme: z.string(), slug: z.string(), themeAccent: z.string(), themeFont: z.string(),
  themeMode: z.string(), themeRadius: z.string(), themeWidth: z.string(), themeChrome: z.string(), themeIndex: z.string(), themeHeader: z.string(),
  bylineName: z.string(), showAgentCredit: z.boolean(), updatedAt: z.number(),
});
export const updatedSiteDtoSchema = siteDtoSchema.extend({ settings: siteSettingsDtoSchema });
const namedChoiceSchema = z.object({ id: z.string(), name: z.string() });
export const themeDtoSchema = z.object({
  template: z.string(), accent: z.string(), font: z.string(), radius: z.string(),
  width: z.string(), chrome: z.string(), index: z.string(), header: z.string(), mode: z.string(), updatedAt: z.number(),
  options: z.object({
    templates: z.array(namedChoiceSchema), accents: z.array(namedChoiceSchema),
    fonts: z.array(namedChoiceSchema), radii: z.array(namedChoiceSchema),
    widths: z.array(namedChoiceSchema), chromes: z.array(namedChoiceSchema), indexes: z.array(namedChoiceSchema), headers: z.array(namedChoiceSchema), modes: z.array(namedChoiceSchema),
  }),
  url: z.string().nullable(), canRevert: z.boolean(),
});
export const voiceSettingsDtoSchema = z.object({
  configured: z.boolean(), audience: z.string(), voiceSummary: z.string(),
  preferRules: z.array(z.string()), avoidRules: z.array(z.string()),
  representativePostIds: z.array(z.string()), warnings: z.array(z.string()),
  updatedByName: z.string().nullable(), updatedAt: z.number().nullable(),
  publishedPosts: z.array(z.object({ id: z.string(), title: z.string(), slug: z.string(), updatedAt: z.number() })),
});
export const signupFormDtoSchema = z.object({
  enabled: z.boolean(), heading: z.string(), description: z.string(), button: z.string(),
  externalForm: z.object({ action: z.string(), emailField: z.string() }).nullable(),
});
/**
 * Present only while the workspace's paid subscription is past_due (hosted only).
 * `paidFeaturesUntil` is the latest guaranteed paid-through ISO time (Polar grace window or a
 * finite sponsorship); null means no guaranteed date — grace ended/unknown, or an indefinite
 * sponsorship keeps paid access — never by itself that features stopped. Agents relay it to the owner.
 */
export const billingNoticeDtoSchema = z.object({
  kind: z.literal('payment_failed'),
  paidFeaturesUntil: z.string().nullable(),
  action: z.string(),
});
/**
 * Only for an integration that reads the site with `VibeCMS-IndexNow: caller`
 * (and publishes with it): the key and the address of the key file the blog
 * serves. Null while IndexNow is off for the blog; absent on other reads.
 */
export const siteIndexNowDtoSchema = z.object({ key: z.string(), keyLocation: z.string() });
export const siteWithSignupFormDtoSchema = siteDtoSchema.extend({ signupForm: signupFormDtoSchema, indexNow: siteIndexNowDtoSchema.nullable().optional(), billingNotice: billingNoticeDtoSchema.optional() });
/** sites.signup_form.update echoes the new site revision for follow-up edits. */
export const signupFormUpdateDtoSchema = signupFormDtoSchema.extend({ updatedAt: z.number().int() });
export const listRedirectsDtoSchema = z.object({
  redirects: z.array(z.object({
    from: z.string(), to: z.string(), createdAt: z.number().int(), updatedAt: z.number().int(),
  })),
  total: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
});
export const setRedirectsDtoSchema = z.object({
  results: z.array(z.object({
    from: z.string(), to: z.string(), status: z.enum(["created", "updated", "unchanged"]),
  })),
  total: z.number().int().nonnegative(),
  limit: z.number().int().nonnegative(),
});
export const deleteRedirectsDtoSchema = z.object({ deleted: z.number().int().nonnegative() });
const subpathCheckIssueDtoSchema = z.object({ code: z.string(), message: z.string() });
const subpathCheckDtoSchema = z.object({
  ok: z.boolean(),
  checkedAt: z.number().int(),
  errors: z.array(subpathCheckIssueDtoSchema),
  warnings: z.array(subpathCheckIssueDtoSchema),
});
const subpathSnippetsDtoSchema = z.object({
  cloudflareWorker: z.object({ code: z.string(), route: z.string() }),
  vercel: z.string(),
  nextjs: z.string(),
  netlify: z.string(),
  nginx: z.string(),
  caddy: z.string(),
});
/** Where this blog is served. `proxyTarget`/`snippets` are owner-level setup secrets. */
export const siteLocationDtoSchema = z.object({
  type: z.enum(['default', 'custom', 'subpath']),
  url: z.string().nullable(),
  status: z.enum(['pending', 'active', 'failed', 'disabled']).nullable(),
  proxyTarget: z.string().optional(),
  snippets: subpathSnippetsDtoSchema.optional(),
  lastCheck: subpathCheckDtoSchema.optional(),
});
export const siteLocationCheckDtoSchema = z.object({ check: subpathCheckDtoSchema, location: siteLocationDtoSchema });
export type SiteLocationDto = z.infer<typeof siteLocationDtoSchema>;
export const tagDtoSchema = z.object({ name: z.string(), postCount: z.number().int().nonnegative() });
/** One vibecms agent skill as listed in /.well-known/agent-skills/index.json. */
export const skillSummaryDtoSchema = z.object({
  name: z.string(),
  description: z.string(),
  url: z.string(),
  digest: z.string(),
});
export const skillListDtoSchema = z.object({ skills: z.array(skillSummaryDtoSchema) });
export const skillDtoSchema = skillSummaryDtoSchema.extend({ content: z.string() });
export type SkillSummaryDto = z.infer<typeof skillSummaryDtoSchema>;
export type SkillDto = z.infer<typeof skillDtoSchema>;
export const analyticsDtoSchema = z.object({
  status: z.enum(['available', 'limited', 'unavailable']), rangeDays: z.union([z.literal(7), z.literal(30), z.literal(90), z.literal(365), z.literal('all')]).optional(),
  retentionDays: z.number(), views: z.number().optional(), previousViews: z.number().nullable().optional(),
  trendPercent: z.number().nullable().optional(), seriesGranularity: z.enum(['day', 'month']).optional(),
  aiReferralViews: z.number().optional(), series: z.array(z.object({ date: z.string(), views: z.number(), aiCrawlerRequests: z.number() })).optional(),
  topPosts: z.array(z.object({ postId: z.string(), slug: z.string(), title: z.string(), views: z.number() })).optional(),
  referrers: z.array(z.object({ domain: z.string(), views: z.number(), ai: z.boolean(), operator: z.string().nullable() })).optional(),
  aiCrawlers: z.object({ status: z.enum(['available', 'unavailable']), lookbackDays: z.number(), requests: z.number(), agents: z.array(z.object({ agent: z.string(), operator: z.string(), category: z.string(), requests: z.number() })) }).optional(),
  agents: z.object({
    total: z.number(),
    byCategory: z.array(z.object({ category: z.string(), fetches: z.number() })),
    topAgents: z.array(z.object({ id: z.string(), label: z.string(), operator: z.string(), category: z.string(), fetches: z.number() })),
    topPosts: z.array(z.object({ postId: z.string(), slug: z.string(), title: z.string(), fetches: z.number() })),
    markdownShare: z.number(), signedShare: z.number(), llmsReads: z.number(),
  }).optional(),
  reason: z.enum(['self_hosted', 'not_configured', 'query_failed']).optional(),
  /** `limited` (free plan): agent reads over the returned days. */
  agentReads: z.number().optional(),
});

export const postSummaryDtoSchema = z.object({
  id: z.string(),
  title: z.string(),
  slug: z.string(),
  publishedSlug: z.string().nullable(),
  url: z.string().nullable(),
  excerpt: z.string().nullable(),
  coverAssetId: z.string().nullable(),
  status: postStatusSchema,
  publishedAt: z.number().nullable(),
  originalPublishedAt: z.number().nullable(),
  tags: z.array(z.string()),
  createdAt: z.number(),
  updatedAt: z.number(),
  scheduledPublish: z.object({
    versionNumber: z.number().int().positive(),
    publishAt: z.number().int(),
    status: z.enum(['pending', 'processing', 'published', 'failed']),
    error: z.string().nullable().optional(),
  }).nullable(),
});

export const postDtoSchema = postSummaryDtoSchema.extend({
  contentMarkdown: z.string(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  presentation: presentationSchema,
  currentVersionNumber: z.number().int().positive(),
  publishedVersionNumber: z.number().int().positive().nullable(),
  previewUrl: z.url().nullable(),
});

export const assetDtoSchema = z.object({
  id: z.string(),
  filename: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  width: z.number().nullable(),
  height: z.number().nullable(),
  altText: z.string().nullable(),
  url: z.string(),
  createdAt: z.number(),
  updatedAt: z.number(),
});

/**
 * Present once, on the publish or upload that brings a free blog to 12 of its
 * 15 published posts or 80 of its 100 images: what the agent passes on to the
 * owner (how many are left, that everything stays online). No plan name, no
 * link.
 */
const planNoticeSchema = z.string().optional();
export const publishedPostDtoSchema = postDtoSchema.extend({ planNotice: planNoticeSchema });
export const uploadedAssetDtoSchema = assetDtoSchema.extend({ planNotice: planNoticeSchema });

export const activityDtoSchema = z.object({
  id: z.string(),
  action: z.string(),
  entityType: z.string(),
  entityId: z.string(),
  summary: z.string(),
  actorType: z.string(),
  actorId: z.string(),
  actorName: z.string(),
  createdAt: z.number(),
});

export const actorTypeDtoSchema = z.enum(["human", "api_key", "agent", "system"]);

export const postVersionSummaryDtoSchema = z.object({
  versionNumber: z.number().int(),
  title: z.string(),
  slug: z.string(),
  status: postStatusSchema,
  changeSummary: z.string().nullable(),
  actorType: actorTypeDtoSchema,
  actorName: z.string(),
  createdAt: z.number(),
});

export const postVersionDtoSchema = postVersionSummaryDtoSchema.extend({
  excerpt: z.string().nullable(),
  contentMarkdown: z.string(),
  coverAssetId: z.string().nullable(),
  seoTitle: z.string().nullable(),
  seoDescription: z.string().nullable(),
  canonicalUrl: z.string().nullable(),
  tags: z.array(z.string()),
  presentation: presentationSchema,
});

export type SiteDto = z.infer<typeof siteDtoSchema>;
export type SiteVoiceProfileDto = z.infer<typeof siteVoiceProfileDtoSchema>;
export type BillingNoticeDto = z.infer<typeof billingNoticeDtoSchema>;
export type PostSummaryDto = z.infer<typeof postSummaryDtoSchema>;
export type PostDto = z.infer<typeof postDtoSchema>;
export type AssetDto = z.infer<typeof assetDtoSchema>;
export type ActivityDto = z.infer<typeof activityDtoSchema>;
export type PostVersionSummaryDto = z.infer<typeof postVersionSummaryDtoSchema>;
export type PostVersionDto = z.infer<typeof postVersionDtoSchema>;

export const formatGuideDtoSchema = z.object({
  activePresetId: z.string(),
  activePresetName: z.string(),
  guideVersion: z.string(),
  rendererVersion: z.string(),
  recommendedComponents: z.array(z.string()),
  presetGuidance: z.string(),
  examples: z.string(),
  /** Structured syntax vocabulary (guide v4+); `examples` stays the prose reference. */
  syntax: z
    .array(z.object({ id: z.string(), summary: z.string(), example: z.string() }))
    .optional(),
  presentationOptions: z.object({
    supportedLayouts: z.array(z.enum(PRESENTATION_LAYOUTS)),
    default: z.object({ layout: z.enum(PRESENTATION_LAYOUTS), toc: z.boolean() }),
    supportsToc: z.boolean(),
    notes: z.string(),
  }),
});

export type FormatGuideDto = z.infer<typeof formatGuideDtoSchema>;

/** One deterministic SEO finding; codes are stable API surface. */
export const seoFindingSchema = z.object({
  code: z.string(),
  severity: z.enum(["error", "warn", "info"]),
  field: z.string(),
  message: z.string(),
  fix: z.string(),
  position: z.number().optional(),
});

export const seoCheckPostDtoSchema = z.object({
  versionNumber: z.number().int(),
  findings: z.array(seoFindingSchema),
});

export const previewPostDtoSchema = z.object({
  previewUrl: z.url().nullable(),
  html: z.string(),
  outline: z.array(z.object({
    depth: z.number(),
    text: z.string(),
    id: z.string(),
  })),
  warnings: z.array(z.string()),
  seo: z.array(seoFindingSchema),
  rendererVersion: z.string(),
  requestedPresentation: presentationSchema,
  resolvedPresentation: z.object({ layout: z.enum(PRESENTATION_LAYOUTS), toc: z.boolean() }),
  presentationWarnings: z.array(z.string()),
});

export type PreviewPostDto = z.infer<typeof previewPostDtoSchema>;

export type SeoFinding = z.infer<typeof seoFindingSchema>;
export type SeoCheckPostDto = z.infer<typeof seoCheckPostDtoSchema>;
