import {
  activityDtoSchema,
  apiErrorEnvelopeSchema,
  archivePostRequestSchema,
  unarchivePostRequestSchema,
  assetDtoSchema,
  createPostRequestSchema,
  formatGuideDtoSchema,
  getAssetRequestSchema,
  updateAssetRequestSchema,
  getFormatGuideRequestSchema,
  getPostRequestSchema,
  getPostBySlugRequestSchema,
  listActivityRequestSchema,
  listPostsRequestSchema,
  operationsByToolName,
  paginationMetaSchema,
  postDtoSchema,
  publishedPostDtoSchema,
  uploadedAssetDtoSchema,
  postSummaryDtoSchema,
  postVersionDtoSchema,
  postVersionSummaryDtoSchema,
  previewPostDtoSchema,
  previewPostRequestSchema,
  publishPostRequestSchema,
  schedulePostRequestSchema,
  unschedulePostRequestSchema,
  rotatePostPreviewRequestSchema,
  restorePostVersionRequestSchema,
  siteWithSignupFormDtoSchema,
  updatePostRequestSchema,
  uploadAssetRequestSchema,
  updateSiteRequestSchema, updateThemeRequestSchema, revertThemeRequestSchema,
  updateVoiceRequestSchema, updateSignupFormRequestSchema, getAnalyticsRequestSchema,
  setSubpathLocationRequestSchema, siteLocationDtoSchema, siteLocationCheckDtoSchema,
  updatedSiteDtoSchema, themeDtoSchema, voiceSettingsDtoSchema, signupFormDtoSchema, tagDtoSchema, analyticsDtoSchema,
  getSkillRequestSchema, skillListDtoSchema, skillDtoSchema,
  seoCheckPostRequestSchema, seoCheckPostDtoSchema,
  listRedirectsRequestSchema, setRedirectsRequestSchema, deleteRedirectsRequestSchema,
  listRedirectsDtoSchema, setRedirectsDtoSchema, deleteRedirectsDtoSchema,
} from "@vc/api-contract";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";

export const bearerSecurity = [{ bearerAuth: [] }];

export const openApiInfo = {
  openapi: "3.1.0" as const,
  info: { title: "vibecms API", version: "1.0.0" },
  security: bearerSecurity,
};

export const bearerAuthSecurityScheme = {
  type: "http" as const,
  scheme: "bearer" as const,
  description: "Workspace API token (vc_…)",
};

function errorResponse(description: string) {
  return {
    description,
    content: { "application/json": { schema: apiErrorEnvelopeSchema } },
  };
}

export const errorResponses = {
  400: errorResponse("Invalid request"),
  401: errorResponse("Missing or invalid bearer token"),
  402: errorResponse("Billing required"),
  403: errorResponse("Forbidden"),
  404: errorResponse("Not found"),
  409: errorResponse("Conflict"),
  429: errorResponse("Rate limit exceeded"),
  500: errorResponse("Internal server error"),
} as const;

type ErrorStatus = keyof typeof errorResponses;

function routeErrors(...statuses: ErrorStatus[]) {
  return Object.fromEntries(statuses.map((status) => [status, errorResponses[status]])) as Record<
    ErrorStatus,
    (typeof errorResponses)[ErrorStatus]
  >;
}

const getSiteOpDef = operationsByToolName["sites.get"];
const listPostsOpDef = operationsByToolName["posts.list"];
const getPostOpDef = operationsByToolName["posts.get"];
const getPostBySlugOpDef = operationsByToolName["posts.get_by_slug"];
const createPostOpDef = operationsByToolName["posts.create"];
const updatePostOpDef = operationsByToolName["posts.update"];
const publishPostOpDef = operationsByToolName["posts.publish"];
const schedulePostOpDef = operationsByToolName["posts.schedule"];
const unschedulePostOpDef = operationsByToolName["posts.unschedule"];
const rotatePostPreviewOpDef = operationsByToolName["posts.preview.rotate"];
const archivePostOpDef = operationsByToolName["posts.archive"];
const unarchivePostOpDef = operationsByToolName["posts.unarchive"];
const uploadAssetOpDef = operationsByToolName["assets.upload"];
const listAssetsOpDef = operationsByToolName["assets.list"];
const getAssetOpDef = operationsByToolName["assets.get"];
const updateAssetOpDef = operationsByToolName["assets.update"];
const deleteAssetOpDef = operationsByToolName["assets.delete"];
const listActivityOpDef = operationsByToolName["activity.list"];
const listPostVersionsOpDef = operationsByToolName["posts.versions.list"];
const getPostVersionOpDef = operationsByToolName["posts.versions.get"];
const restorePostVersionOpDef = operationsByToolName["posts.versions.restore"];
const getFormatGuideOpDef = operationsByToolName["posts.format_guide"];
const previewPostOpDef = operationsByToolName["posts.preview"];
const seoCheckPostOpDef = operationsByToolName["posts.seo_check"];

const getSiteLocationOpDef = operationsByToolName["sites.location.get"];
const setSubpathLocationOpDef = operationsByToolName["sites.location.set_subpath"];
const checkSiteLocationOpDef = operationsByToolName["sites.location.check"];
const removeSiteLocationOpDef = operationsByToolName["sites.location.remove"];

const listPostsResponseSchema = z.object({
  posts: z.array(postSummaryDtoSchema),
  pagination: paginationMetaSchema,
});

const postIdParamsSchema = getPostRequestSchema;
const postSlugParamsSchema = getPostBySlugRequestSchema;
const updatePostBodySchema = updatePostRequestSchema.omit({ postId: true });
const publishPostBodySchema = publishPostRequestSchema.omit({ postId: true });
const schedulePostBodySchema = schedulePostRequestSchema.omit({ postId: true });
const getSiteHeadersSchema = z.object({
  "vibecms-indexnow": z.literal("caller").optional().openapi({
    description: "Send `caller` when your integration submits the blog's URLs to IndexNow itself: the response then includes `indexNow` (key and keyLocation, or null while IndexNow is off for the blog).",
  }),
});
const publishPostHeadersSchema = z.object({
  "vibecms-indexnow": z.literal("caller").optional().openapi({
    description: "Send `caller` when your integration submits the post's URLs to IndexNow itself: this publish then sends no IndexNow request. Read the key and keyLocation from GET /site `indexNow`.",
  }),
});
const restorePostVersionBodySchema = restorePostVersionRequestSchema.omit({ postId: true, versionNumber: true });

const postVersionParamsSchema = z.object({
  postId: z.string().min(1),
  versionNumber: z.coerce.number().int().min(1),
});
const assetIdParamsSchema = getAssetRequestSchema;
const updateAssetBodySchema = updateAssetRequestSchema.omit({ assetId: true });

export const getSiteRoute = createRoute({
  method: "get",
  path: "/site",
  operationId: getSiteOpDef.operationId,
  description: getSiteOpDef.description,
  security: bearerSecurity,
  request: { headers: getSiteHeadersSchema },
  responses: {
    200: {
      description: "Current site",
      content: { "application/json": { schema: siteWithSignupFormDtoSchema.nullable() } },
    },
    ...routeErrors(401, 403, 429, 500),
  },
});

export const updateSiteRoute = createRoute({
  method: 'patch', path: '/site', operationId: operationsByToolName['sites.update'].operationId,
  description: operationsByToolName['sites.update'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: updateSiteRequestSchema } } } },
  responses: { 200: { description: 'Updated site', content: { 'application/json': { schema: updatedSiteDtoSchema } } }, ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});
export const getThemeRoute = createRoute({
  method: 'get', path: '/site/theme', operationId: operationsByToolName['sites.theme.get'].operationId,
  description: operationsByToolName['sites.theme.get'].description, security: bearerSecurity,
  responses: { 200: { description: 'Current theme and options', content: { 'application/json': { schema: themeDtoSchema } } }, ...routeErrors(401, 403, 429, 500) },
});
export const updateThemeRoute = createRoute({
  method: 'patch', path: '/site/theme', operationId: operationsByToolName['sites.theme.update'].operationId,
  description: operationsByToolName['sites.theme.update'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: updateThemeRequestSchema } } } },
  responses: { 200: { description: 'Updated theme', content: { 'application/json': { schema: themeDtoSchema } } }, ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});
export const revertThemeRoute = createRoute({
  method: 'post', path: '/site/theme/revert', operationId: operationsByToolName['sites.theme.revert'].operationId,
  description: operationsByToolName['sites.theme.revert'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: revertThemeRequestSchema } } } },
  responses: { 200: { description: 'Restored theme', content: { 'application/json': { schema: themeDtoSchema } } }, ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});
export const updateVoiceRoute = createRoute({
  method: 'put', path: '/site/voice', operationId: operationsByToolName['sites.voice.update'].operationId,
  description: operationsByToolName['sites.voice.update'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: updateVoiceRequestSchema } } } },
  responses: { 200: { description: 'Updated voice', content: { 'application/json': { schema: voiceSettingsDtoSchema } } }, ...routeErrors(400, 401, 403, 409, 429, 500) },
});
export const updateSignupFormRoute = createRoute({
  method: 'patch', path: '/site/signup-form', operationId: operationsByToolName['sites.signup_form.update'].operationId,
  description: operationsByToolName['sites.signup_form.update'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: updateSignupFormRequestSchema } } } },
  responses: { 200: { description: 'Updated signup form', content: { 'application/json': { schema: signupFormDtoSchema } } }, ...routeErrors(400, 401, 403, 409, 429, 500) },
});
export const listTagsRoute = createRoute({
  method: 'get', path: '/tags', operationId: operationsByToolName['tags.list'].operationId,
  description: operationsByToolName['tags.list'].description, security: bearerSecurity,
  responses: { 200: { description: 'Tags in use', content: { 'application/json': { schema: z.array(tagDtoSchema) } } }, ...routeErrors(401, 403, 429, 500) },
});
export const getAnalyticsRoute = createRoute({
  method: 'get', path: '/analytics', operationId: operationsByToolName['analytics.get'].operationId,
  description: operationsByToolName['analytics.get'].description, security: bearerSecurity,
  request: { query: getAnalyticsRequestSchema },
  responses: { 200: { description: 'Aggregate analytics', content: { 'application/json': { schema: analyticsDtoSchema } } }, ...routeErrors(400, 401, 402, 403, 429, 500) },
});
export const listSkillsRoute = createRoute({
  method: 'get', path: '/skills', operationId: operationsByToolName['skills.list'].operationId,
  description: operationsByToolName['skills.list'].description, security: bearerSecurity,
  responses: { 200: { description: 'vibecms agent skills', content: { 'application/json': { schema: skillListDtoSchema } } }, ...routeErrors(401, 429, 500) },
});
export const getSkillRoute = createRoute({
  method: 'get', path: '/skills/{name}', operationId: operationsByToolName['skills.get'].operationId,
  description: operationsByToolName['skills.get'].description, security: bearerSecurity,
  request: { params: getSkillRequestSchema },
  responses: { 200: { description: 'One skill with its full SKILL.md', content: { 'application/json': { schema: skillDtoSchema } } }, ...routeErrors(400, 401, 404, 429, 500) },
});

export const getSiteLocationRoute = createRoute({
  method: 'get', path: '/site/location', operationId: getSiteLocationOpDef.operationId,
  description: getSiteLocationOpDef.description, security: bearerSecurity,
  responses: { 200: { description: 'Current public location', content: { 'application/json': { schema: siteLocationDtoSchema } } }, ...routeErrors(401, 403, 429, 500) },
});
export const setSubpathLocationRoute = createRoute({
  method: 'put', path: '/site/location', operationId: setSubpathLocationOpDef.operationId,
  description: setSubpathLocationOpDef.description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: setSubpathLocationRequestSchema } } } },
  responses: { 200: { description: 'Subpath location with proxy target and snippets', content: { 'application/json': { schema: siteLocationDtoSchema } } }, ...routeErrors(400, 401, 402, 403, 404, 409, 429, 500) },
});
export const checkSiteLocationRoute = createRoute({
  method: 'post', path: '/site/location/check', operationId: checkSiteLocationOpDef.operationId,
  description: checkSiteLocationOpDef.description, security: bearerSecurity,
  responses: { 200: { description: 'Setup check result and location', content: { 'application/json': { schema: siteLocationCheckDtoSchema } } }, ...routeErrors(401, 402, 403, 404, 429, 500) },
});
export const removeSiteLocationRoute = createRoute({
  method: 'delete', path: '/site/location', operationId: removeSiteLocationOpDef.operationId,
  description: removeSiteLocationOpDef.description, security: bearerSecurity,
  responses: { 200: { description: 'Resulting location', content: { 'application/json': { schema: siteLocationDtoSchema } } }, ...routeErrors(401, 402, 403, 404, 429, 500) },
});
export const listRedirectsRoute = createRoute({
  method: 'get', path: '/site/redirects', operationId: operationsByToolName['redirects.list'].operationId,
  description: operationsByToolName['redirects.list'].description, security: bearerSecurity,
  request: { query: listRedirectsRequestSchema },
  responses: { 200: { description: 'Redirects and plan limit', content: { 'application/json': { schema: listRedirectsDtoSchema } } }, ...routeErrors(400, 401, 403, 429, 500) },
});
export const setRedirectsRoute = createRoute({
  method: 'post', path: '/site/redirects', operationId: operationsByToolName['redirects.set'].operationId,
  description: operationsByToolName['redirects.set'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: setRedirectsRequestSchema } } } },
  responses: { 200: { description: 'Redirect results and plan limit', content: { 'application/json': { schema: setRedirectsDtoSchema } } }, ...routeErrors(400, 401, 402, 403, 429, 500) },
});
export const deleteRedirectsRoute = createRoute({
  method: 'post', path: '/site/redirects/delete', operationId: operationsByToolName['redirects.delete'].operationId,
  description: operationsByToolName['redirects.delete'].description, security: bearerSecurity,
  request: { body: { required: true, content: { 'application/json': { schema: deleteRedirectsRequestSchema } } } },
  responses: { 200: { description: 'Deleted redirect count', content: { 'application/json': { schema: deleteRedirectsDtoSchema } } }, ...routeErrors(400, 401, 403, 429, 500) },
});

export const listPostsRoute = createRoute({
  method: "get",
  path: "/posts",
  operationId: listPostsOpDef.operationId,
  description: listPostsOpDef.description,
  security: bearerSecurity,
  request: {
    query: listPostsRequestSchema,
  },
  responses: {
    200: {
      description: "Bounded post summaries",
      content: { "application/json": { schema: listPostsResponseSchema } },
    },
    ...routeErrors(400, 401, 403, 429, 500),
  },
});

export const getPostBySlugRoute = createRoute({
  method: "get",
  path: "/posts/by-slug/{slug}",
  operationId: getPostBySlugOpDef.operationId,
  description: getPostBySlugOpDef.description,
  security: bearerSecurity,
  request: {
    params: postSlugParamsSchema,
  },
  responses: {
    200: {
      description: "Post with full Markdown",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const getPostRoute = createRoute({
  method: "get",
  path: "/posts/{postId}",
  operationId: getPostOpDef.operationId,
  description: getPostOpDef.description,
  security: bearerSecurity,
  request: {
    params: postIdParamsSchema,
  },
  responses: {
    200: {
      description: "Post with full Markdown",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const createPostRoute = createRoute({
  method: "post",
  path: "/posts",
  operationId: createPostOpDef.operationId,
  description: createPostOpDef.description,
  security: bearerSecurity,
  request: {
    body: {
      content: { "application/json": { schema: createPostRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: "Created post",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 409, 429, 500),
  },
});

export const updatePostRoute = createRoute({
  method: "patch",
  path: "/posts/{postId}",
  operationId: updatePostOpDef.operationId,
  description: updatePostOpDef.description,
  security: bearerSecurity,
  request: {
    params: postIdParamsSchema,
    body: {
      content: { "application/json": { schema: updatePostBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: "Updated post",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500),
  },
});

export const publishPostRoute = createRoute({
  method: "post",
  path: "/posts/{postId}/publish",
  operationId: publishPostOpDef.operationId,
  description: publishPostOpDef.description,
  security: bearerSecurity,
  request: {
    params: postIdParamsSchema,
    headers: publishPostHeadersSchema,
    body: {
      content: { "application/json": { schema: publishPostBodySchema } },
      required: true,
    },
  },
  responses: {
    200: {
      description: "Published post",
      content: { "application/json": { schema: publishedPostDtoSchema } },
    },
    ...routeErrors(400, 401, 402, 403, 404, 409, 429, 500),
  },
});

export const schedulePostRoute = createRoute({
  method: "post", path: "/posts/{postId}/schedule",
  operationId: schedulePostOpDef.operationId, description: schedulePostOpDef.description,
  security: bearerSecurity,
  request: { params: postIdParamsSchema, body: { required: true, content: { "application/json": { schema: schedulePostBodySchema } } } },
  responses: { 200: { description: "Scheduled post", content: { "application/json": { schema: postDtoSchema } } },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});

export const unschedulePostRoute = createRoute({
  method: "post", path: "/posts/{postId}/unschedule",
  operationId: unschedulePostOpDef.operationId, description: unschedulePostOpDef.description,
  security: bearerSecurity, request: { params: unschedulePostRequestSchema },
  responses: { 200: { description: "Unscheduled post", content: { "application/json": { schema: postDtoSchema } } },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});

export const rotatePostPreviewRoute = createRoute({
  method: "post", path: "/posts/{postId}/preview/rotate",
  operationId: rotatePostPreviewOpDef.operationId, description: rotatePostPreviewOpDef.description,
  security: bearerSecurity, request: { params: rotatePostPreviewRequestSchema },
  responses: { 200: { description: "Rotated private preview link", content: { "application/json": { schema: postDtoSchema } } },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500) },
});

export const archivePostRoute = createRoute({
  method: "post",
  path: "/posts/{postId}/archive",
  operationId: archivePostOpDef.operationId,
  description: archivePostOpDef.description,
  security: bearerSecurity,
  request: {
    params: archivePostRequestSchema.pick({ postId: true }),
    body: { required: false, content: { "application/json": { schema: archivePostRequestSchema.partial() } } },
  },
  responses: {
    200: {
      description: "Archived post",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500),
  },
});

export const unarchivePostRoute = createRoute({
  method: "post",
  path: "/posts/{postId}/unarchive",
  operationId: unarchivePostOpDef.operationId,
  description: unarchivePostOpDef.description,
  security: bearerSecurity,
  request: { params: unarchivePostRequestSchema },
  responses: {
    200: { description: "Restored draft post", content: { "application/json": { schema: postDtoSchema } } },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const uploadAssetRoute = createRoute({
  method: "post",
  path: "/assets",
  operationId: uploadAssetOpDef.operationId,
  description: uploadAssetOpDef.description,
  security: bearerSecurity,
  request: {
    body: {
      content: { "application/json": { schema: uploadAssetRequestSchema } },
      required: true,
    },
  },
  responses: {
    201: {
      description: "Uploaded asset",
      content: { "application/json": { schema: uploadedAssetDtoSchema } },
    },
    ...routeErrors(400, 401, 402, 403, 429, 500),
  },
});

export const listAssetsRoute = createRoute({
  method: "get",
  path: "/assets",
  operationId: listAssetsOpDef.operationId,
  description: listAssetsOpDef.description,
  security: bearerSecurity,
  responses: {
    200: {
      description: "Image assets for the current site, newest first",
      content: { "application/json": { schema: z.array(assetDtoSchema) } },
    },
    ...routeErrors(401, 403, 429, 500),
  },
});

export const getAssetRoute = createRoute({
  method: "get",
  path: "/assets/{assetId}",
  operationId: getAssetOpDef.operationId,
  description: getAssetOpDef.description,
  security: bearerSecurity,
  request: {
    params: assetIdParamsSchema,
  },
  responses: {
    200: {
      description: "Asset metadata + public URL",
      content: { "application/json": { schema: assetDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const updateAssetRoute = createRoute({
  method: "patch",
  path: "/assets/{assetId}",
  operationId: updateAssetOpDef.operationId,
  description: updateAssetOpDef.description,
  security: bearerSecurity,
  request: {
    params: assetIdParamsSchema,
    body: { content: { "application/json": { schema: updateAssetBodySchema } }, required: true },
  },
  responses: {
    200: { description: "Updated asset", content: { "application/json": { schema: assetDtoSchema } } },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500),
  },
});

export const deleteAssetRoute = createRoute({
  method: "delete",
  path: "/assets/{assetId}",
  operationId: deleteAssetOpDef.operationId,
  description: deleteAssetOpDef.description,
  security: bearerSecurity,
  request: {
    params: assetIdParamsSchema,
  },
  responses: {
    200: {
      description: "Deleted asset metadata",
      content: { "application/json": { schema: assetDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500),
  },
});

export const listActivityRoute = createRoute({
  method: "get",
  path: "/activity",
  operationId: listActivityOpDef.operationId,
  description: listActivityOpDef.description,
  security: bearerSecurity,
  request: {
    query: listActivityRequestSchema,
  },
  responses: {
    200: {
      description: "Recent activity",
      content: { "application/json": { schema: z.array(activityDtoSchema) } },
    },
    ...routeErrors(400, 401, 403, 429, 500),
  },
});

export const listPostVersionsRoute = createRoute({
  method: "get",
  path: "/posts/{postId}/versions",
  operationId: listPostVersionsOpDef.operationId,
  description: listPostVersionsOpDef.description,
  security: bearerSecurity,
  request: {
    params: postIdParamsSchema,
  },
  responses: {
    200: {
      description: "Post version history",
      content: { "application/json": { schema: z.array(postVersionSummaryDtoSchema) } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const getPostVersionRoute = createRoute({
  method: "get",
  path: "/posts/{postId}/versions/{versionNumber}",
  operationId: getPostVersionOpDef.operationId,
  description: getPostVersionOpDef.description,
  security: bearerSecurity,
  request: {
    params: postVersionParamsSchema,
  },
  responses: {
    200: {
      description: "Post version with full Markdown",
      content: { "application/json": { schema: postVersionDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

export const restorePostVersionRoute = createRoute({
  method: "post",
  path: "/posts/{postId}/versions/{versionNumber}/restore",
  operationId: restorePostVersionOpDef.operationId,
  description: restorePostVersionOpDef.description,
  security: bearerSecurity,
  request: {
    params: postVersionParamsSchema,
    body: {
      required: true,
      content: { "application/json": { schema: restorePostVersionBodySchema } },
    },
  },
  responses: {
    200: {
      description: "Updated post after restore",
      content: { "application/json": { schema: postDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 409, 429, 500),
  },
});

export const getFormatGuideRoute = createRoute({
  method: "get",
  path: "/posts/format-guide",
  operationId: getFormatGuideOpDef.operationId,
  description: getFormatGuideOpDef.description,
  security: bearerSecurity,
  request: {
    query: getFormatGuideRequestSchema,
  },
  responses: {
    200: {
      description: "Post formatting syntax guide",
      content: { "application/json": { schema: formatGuideDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 429, 500),
  },
});

export const previewPostRoute = createRoute({
  method: "post",
  path: "/posts/preview",
  operationId: previewPostOpDef.operationId,
  description: previewPostOpDef.description,
  security: bearerSecurity,
  request: {
    body: { content: { "application/json": { schema: previewPostRequestSchema } } },
  },
  responses: {
    200: {
      description: "Rendered preview",
      content: { "application/json": { schema: previewPostDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 429, 500),
  },
});

const seoCheckQuerySchema = seoCheckPostRequestSchema.omit({ postId: true });

export const seoCheckPostRoute = createRoute({
  method: "get",
  path: "/posts/{postId}/seo",
  operationId: seoCheckPostOpDef.operationId,
  description: seoCheckPostOpDef.description,
  security: bearerSecurity,
  request: {
    params: postIdParamsSchema,
    query: seoCheckQuerySchema,
  },
  responses: {
    200: {
      description: "SEO findings for the post's current tip",
      content: { "application/json": { schema: seoCheckPostDtoSchema } },
    },
    ...routeErrors(400, 401, 403, 404, 429, 500),
  },
});

/** All REST operation route definitions (order is stable for spec generation). */
export const apiV1OperationRoutes = [
  getSiteRoute,
  updateSiteRoute, getThemeRoute, updateThemeRoute, revertThemeRoute, updateVoiceRoute, updateSignupFormRoute, listTagsRoute, getAnalyticsRoute,
  listSkillsRoute, getSkillRoute,
  getSiteLocationRoute, setSubpathLocationRoute, checkSiteLocationRoute, removeSiteLocationRoute,
  listRedirectsRoute, setRedirectsRoute, deleteRedirectsRoute,
  listPostsRoute,
  getPostBySlugRoute,
  getPostRoute,
  createPostRoute,
  updatePostRoute,
  publishPostRoute,
  schedulePostRoute,
  unschedulePostRoute,
  rotatePostPreviewRoute,
  archivePostRoute,
  unarchivePostRoute,
  uploadAssetRoute,
  listAssetsRoute,
  getAssetRoute,
  updateAssetRoute,
  deleteAssetRoute,
  listActivityRoute,
  listPostVersionsRoute,
  getPostVersionRoute,
  restorePostVersionRoute,
  getFormatGuideRoute,
  previewPostRoute,
  seoCheckPostRoute,
] as const;

const noopHandler = async (c: { json: (body: unknown, status: number) => Response }) => c.json({}, 501);

/**
 * Builds the OpenAPI 3.1 document without importing worker env or operation handlers.
 * Safe to run from plain Node (see `pnpm openapi:gen`).
 */
export function buildOpenApiDocument() {
  const app = new OpenAPIHono().basePath("/api/v1");

  app.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", bearerAuthSecurityScheme);

  for (const route of apiV1OperationRoutes) {
    app.openapi(route, noopHandler as never);
  }

  return app.getOpenAPI31Document(openApiInfo);
}
