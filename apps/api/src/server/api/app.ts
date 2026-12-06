import { AppError, RateLimitError } from "@vc/core";
import { FORM_STATUS } from "@vc/config";
import { UploadError } from "@/server/media";
import { apiReference } from "@scalar/hono-api-reference";
import { OpenAPIHono } from "@hono/zod-openapi";
import { env } from "cloudflare:workers";
import { authenticateBearerToken } from "@/server/api-keys";
import { agentErrorDetails, invalidApiKeyMessage } from "@/server/agent-errors";
import {
  archivePostOp,
  unarchivePostOp,
  createPostOp,
  deleteAssetOp,
  updateAssetOp,
  getAssetOp,
  getFormatGuideOp,
  getPostOp,
  getPostBySlugOp,
  getPostVersionOp,
  getSiteOp,
  listActivityOp,
  listAssetsOp,
  listPostsOp,
  listPostVersionsOp,
  previewPostOp,
  publishPostOp,
  schedulePostOp,
  unschedulePostOp,
  rotatePostPreviewOp,
  restorePostVersionOp,
  searchPostsOp,
  updatePostOp,
  uploadAssetOp,
  seoCheckPostOp,
  type OperationContext,
  updateSiteOp, getThemeOp, updateThemeOp, revertThemeOp, updateVoiceOp, updateSignupFormOp, listTagsOp, getAnalyticsOp, listSkillsOp, getSkillOp,
  getSiteLocationOp, setSubpathLocationOp, checkSiteLocationOp, removeSiteLocationOp,
  listRedirectsOp, setRedirectsOp, deleteRedirectsOp,
} from "@/server/operations";
import { apiRateLimitHeaders, apiRetryAfterSeconds, enforceApiBudget, type ApiUsageKind } from "@/server/usage";
import { logUnhandledException } from "@/server/request-logging";
import {
  archivePostRoute,
  unarchivePostRoute,
  bearerAuthSecurityScheme,
  createPostRoute,
  deleteAssetRoute,
  updateAssetRoute,
  getAssetRoute,
  getFormatGuideRoute,
  getPostRoute,
  getPostBySlugRoute,
  getPostVersionRoute,
  getSiteRoute,
  listActivityRoute,
  listAssetsRoute,
  listPostsRoute,
  listPostVersionsRoute,
  openApiInfo,
  previewPostRoute,
  publishPostRoute,
  schedulePostRoute,
  unschedulePostRoute,
  rotatePostPreviewRoute,
  restorePostVersionRoute,
  updatePostRoute,
  uploadAssetRoute,
  updateSiteRoute, getThemeRoute, updateThemeRoute, revertThemeRoute, updateVoiceRoute, updateSignupFormRoute, listTagsRoute, getAnalyticsRoute,
  listSkillsRoute, getSkillRoute,
  getSiteLocationRoute, setSubpathLocationRoute, checkSiteLocationRoute, removeSiteLocationRoute,
  seoCheckPostRoute,
  listRedirectsRoute, setRedirectsRoute, deleteRedirectsRoute,
} from "@/server/api/routes";

type ApiEnv = {
  /** Passed by the outer worker: apiV1App.fetch(request, { requestId }). */
  Bindings: { requestId?: string };
  Variables: {
    ctx: OperationContext;
  };
};

function forceQuotaForSmoke(request: Request) {
  return String(env.APP_ENV) !== "production" && request.headers.get("x-vibecms-quota-smoke") === "1";
}

// Fail closed: every non-safe method is charged as a write.
function usageKind(method: string): ApiUsageKind {
  return method === "GET" || method === "HEAD" || method === "OPTIONS" ? "read" : "write";
}

function zodValidationMessage(error: unknown) {
  if (!(error instanceof Error) || error.name !== "ZodError") return null;
  const issues = (error as Error & { issues?: Array<{ path?: Array<string | number>; message?: string }> }).issues;
  if (!Array.isArray(issues) || issues.length === 0) return "Invalid request";
  return issues
    .slice(0, 5)
    .map((issue) => `${issue.path?.join(".") || "input"}: ${issue.message || "Invalid value"}`)
    .join("; ");
}

function errorEnvelope(code: string, message: string, details?: unknown, retryAfterSeconds?: number) {
  const presented = agentErrorDetails(code, message, details);
  return {
    error: {
      code,
      message: presented.message,
      ...(presented.details !== undefined ? { details: presented.details } : {}),
      ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
    },
  };
}

function statusForAppError(error: AppError) {
  switch (error.code) {
    case "UNAUTHORIZED":
      return 401;
    case "FORBIDDEN":
      return 403;
    case "BILLING_REQUIRED":
      return 402;
    case "NOT_FOUND":
      return 404;
    case "CONFLICT":
      return 409;
    case "RATE_LIMIT":
      return 429;
    case "VALIDATION_ERROR":
      return 400;
    default:
      return error.status >= 400 && error.status < 600 ? error.status : 500;
  }
}

function publicAppErrorCode(error: AppError) {
  if (error.status === 400) return "VALIDATION_ERROR";
  return [
    "UNAUTHORIZED",
    "FORBIDDEN",
    "BILLING_REQUIRED",
    "NOT_FOUND",
    "CONFLICT",
    "RATE_LIMIT",
    "VALIDATION_ERROR",
    "ANALYTICS_PAID_PLAN",
  ].includes(error.code)
    ? error.code
    : "INTERNAL_ERROR";
}

function isPublicApiDocPath(path: string) {
  return (
    path === "/api/v1/openapi.json" ||
    path.endsWith("/openapi.json") ||
    path === "/api/v1/docs" ||
    path.endsWith("/docs")
  );
}

export const apiV1App = new OpenAPIHono<ApiEnv>({
  defaultHook: (result, c) => {
    if (!result.success) {
      const message = zodValidationMessage(result.error) ?? "Invalid request";
      return c.json(errorEnvelope("VALIDATION_ERROR", message), 400);
    }
  },
}).basePath("/api/v1");

apiV1App.openAPIRegistry.registerComponent("securitySchemes", "bearerAuth", bearerAuthSecurityScheme);

apiV1App.doc31("/openapi.json", openApiInfo);

apiV1App.get(
  "/docs",
  apiReference({
    url: "/api/v1/openapi.json",
  }),
);

apiV1App.use("*", async (c, next) => {
  if (isPublicApiDocPath(c.req.path)) {
    return next();
  }

  const auth = await authenticateBearerToken(c.req.raw);
  if (!auth) {
    return c.json(errorEnvelope("UNAUTHORIZED", invalidApiKeyMessage()), 401);
  }

  c.set("ctx", {
    actor: auth.actor,
    siteId: auth.siteId,
    workspaceId: auth.workspaceId,
    tokenId: auth.tokenId,
  });

  await enforceApiBudget({
    workspaceId: auth.workspaceId,
    siteId: auth.siteId,
    tokenId: auth.tokenId,
    kind: usageKind(c.req.method),
    force: forceQuotaForSmoke(c.req.raw),
  });

  return next();
});

apiV1App.openapi(getSiteRoute, async (c) => {
  const site = await getSiteOp(c.get("ctx"), { indexNow: c.req.valid("header")["vibecms-indexnow"] });
  return c.json(site, 200);
});

apiV1App.openapi(updateSiteRoute, async (c) => c.json(await updateSiteOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(getThemeRoute, async (c) => c.json(await getThemeOp(c.get('ctx')), 200));
apiV1App.openapi(updateThemeRoute, async (c) => c.json(await updateThemeOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(revertThemeRoute, async (c) => c.json(await revertThemeOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(updateVoiceRoute, async (c) => c.json(await updateVoiceOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(updateSignupFormRoute, async (c) => c.json(await updateSignupFormOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(listTagsRoute, async (c) => c.json(await listTagsOp(c.get('ctx')), 200));
apiV1App.openapi(getAnalyticsRoute, async (c) => c.json(await getAnalyticsOp(c.get('ctx'), c.req.valid('query')), 200));
apiV1App.openapi(listSkillsRoute, async (c) => c.json(await listSkillsOp(), 200));
apiV1App.openapi(getSkillRoute, async (c) => c.json(await getSkillOp(c.req.valid('param')), 200));

apiV1App.openapi(getSiteLocationRoute, async (c) => c.json(await getSiteLocationOp(c.get('ctx')), 200));
apiV1App.openapi(setSubpathLocationRoute, async (c) => c.json(await setSubpathLocationOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(checkSiteLocationRoute, async (c) => c.json(await checkSiteLocationOp(c.get('ctx')), 200));
apiV1App.openapi(removeSiteLocationRoute, async (c) => c.json(await removeSiteLocationOp(c.get('ctx')), 200));
apiV1App.openapi(listRedirectsRoute, async (c) => c.json(await listRedirectsOp(c.get('ctx'), c.req.valid('query')), 200));
apiV1App.openapi(setRedirectsRoute, async (c) => c.json(await setRedirectsOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(deleteRedirectsRoute, async (c) => c.json(await deleteRedirectsOp(c.get('ctx'), c.req.valid('json')), 200));
apiV1App.openapi(listPostsRoute, async (c) => {
  const query = c.req.valid("query");
  const posts = await listPostsOp(c.get("ctx"), query);
  return c.json(
    {
      posts,
      pagination: { limit: query.limit, offset: query.offset, count: posts.length },
    },
    200,
  );
});

// Static routes MUST precede parametrized post routes or they are shadowed.
apiV1App.openapi(getFormatGuideRoute, async (c) => {
  const query = c.req.valid("query");
  const guide = await getFormatGuideOp(c.get("ctx"), query);
  return c.json(guide, 200);
});

apiV1App.openapi(getPostBySlugRoute, async (c) => {
  const { slug } = c.req.valid("param");
  const post = await getPostBySlugOp(c.get("ctx"), { slug });
  return c.json(post, 200);
});

apiV1App.openapi(getPostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const post = await getPostOp(c.get("ctx"), { postId });
  return c.json(post, 200);
});

apiV1App.openapi(createPostRoute, async (c) => {
  const body = c.req.valid("json");
  const post = await createPostOp(c.get("ctx"), body);
  return c.json(post, 201);
});

apiV1App.openapi(updatePostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const body = c.req.valid("json");
  const post = await updatePostOp(c.get("ctx"), { postId, ...body });
  return c.json(post, 200);
});

apiV1App.openapi(publishPostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const indexNow = c.req.valid("header")["vibecms-indexnow"];
  const post = await publishPostOp(c.get("ctx"), { postId, ...c.req.valid("json") }, { indexNow });
  return c.json(post, 200);
});

apiV1App.openapi(schedulePostRoute, async (c) => {
  const { postId } = c.req.valid('param');
  return c.json(await schedulePostOp(c.get('ctx'), { postId, ...c.req.valid('json') }), 200);
});

apiV1App.openapi(unschedulePostRoute, async (c) => {
  return c.json(await unschedulePostOp(c.get('ctx'), c.req.valid('param')), 200);
});

apiV1App.openapi(rotatePostPreviewRoute, async (c) => {
  return c.json(await rotatePostPreviewOp(c.get('ctx'), c.req.valid('param')), 200);
});

apiV1App.openapi(archivePostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const { expectedVersionNumber } = c.req.valid("json") ?? {};
  const post = await archivePostOp(c.get("ctx"), { postId, expectedVersionNumber });
  return c.json(post, 200);
});

apiV1App.openapi(unarchivePostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  return c.json(await unarchivePostOp(c.get("ctx"), { postId }), 200);
});

apiV1App.openapi(uploadAssetRoute, async (c) => {
  const body = c.req.valid("json");
  const asset = await uploadAssetOp(c.get("ctx"), body);
  return c.json(asset, 201);
});

apiV1App.openapi(listAssetsRoute, async (c) => {
  const assets = await listAssetsOp(c.get("ctx"));
  return c.json(assets, 200);
});

// Static GET /assets must precede the parametrized routes to avoid shadowing.
apiV1App.openapi(getAssetRoute, async (c) => {
  const { assetId } = c.req.valid("param");
  const asset = await getAssetOp(c.get("ctx"), { assetId });
  return c.json(asset, 200);
});

apiV1App.openapi(deleteAssetRoute, async (c) => {
  const { assetId } = c.req.valid("param");
  const asset = await deleteAssetOp(c.get("ctx"), { assetId });
  return c.json(asset, 200);
});

apiV1App.openapi(updateAssetRoute, async (c) => {
  const { assetId } = c.req.valid("param");
  const { altText } = c.req.valid("json");
  return c.json(await updateAssetOp(c.get("ctx"), { assetId, altText }), 200);
});

apiV1App.openapi(listActivityRoute, async (c) => {
  const query = c.req.valid("query");
  const activity = await listActivityOp(c.get("ctx"), query);
  return c.json(activity, 200);
});

apiV1App.openapi(listPostVersionsRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const versions = await listPostVersionsOp(c.get("ctx"), { postId });
  return c.json(versions, 200);
});

apiV1App.openapi(getPostVersionRoute, async (c) => {
  const { postId, versionNumber } = c.req.valid("param");
  const version = await getPostVersionOp(c.get("ctx"), { postId, versionNumber });
  return c.json(version, 200);
});

apiV1App.openapi(restorePostVersionRoute, async (c) => {
  const { postId, versionNumber } = c.req.valid("param");
  const { expectedVersionNumber } = c.req.valid("json");
  const post = await restorePostVersionOp(c.get("ctx"), { postId, versionNumber, expectedVersionNumber });
  return c.json(post, 200);
});

apiV1App.openapi(previewPostRoute, async (c) => {
  const body = c.req.valid("json");
  const result = await previewPostOp(c.get("ctx"), body);
  return c.json(result, 200);
});

apiV1App.openapi(seoCheckPostRoute, async (c) => {
  const { postId } = c.req.valid("param");
  const { focusKeyword } = c.req.valid("query");
  return c.json(
    await seoCheckPostOp(c.get("ctx"), { postId, focusKeyword }),
    200,
  );
});

apiV1App.onError((err, c) => {
  if (err instanceof UploadError) {
    return c.json(errorEnvelope(err.code, FORM_STATUS[err.code]?.message ?? 'Upload failed.'), err.code === 'media_quota_free' ? 402 : 400);
  }
  if (err instanceof RateLimitError) {
    const retryAfterSeconds = apiRetryAfterSeconds(err);
    return c.json(
      errorEnvelope("RATE_LIMIT", err.message, undefined, retryAfterSeconds),
      429,
      {
        ...(apiRateLimitHeaders(err) as Record<string, string> | undefined),
        ...(retryAfterSeconds !== undefined ? { "Retry-After": String(retryAfterSeconds) } : {}),
      },
    );
  }
  if (err instanceof AppError) {
    const status = statusForAppError(err);
    const code = publicAppErrorCode(err);
    const message = code === "INTERNAL_ERROR" ? "Request failed" : err.message;
    const retryAfterSeconds = code === "RATE_LIMIT" ? apiRetryAfterSeconds(err) : undefined;
    return c.json(
      errorEnvelope(code, message, undefined, retryAfterSeconds),
      status as 401,
      retryAfterSeconds !== undefined ? { "Retry-After": String(retryAfterSeconds) } : undefined,
    );
  }
  const zodMessage = zodValidationMessage(err);
  if (zodMessage) {
    return c.json(errorEnvelope("VALIDATION_ERROR", zodMessage), 400);
  }
  logUnhandledException({
    surface: "rest",
    requestId: c.env?.requestId ?? null,
    method: c.req.method,
    url: c.req.url,
    cfRay: c.req.header("cf-ray") ?? null,
    error: err,
  });
  return c.json(errorEnvelope("INTERNAL_ERROR", "Request failed"), 500);
});
