import { renderRichContent, type CodeHighlighter } from "@vc/content";
import {
  PresentedPostArticle,
  articleHasToc,
  siteThemeRootAttributes,
} from "@vc/content/presented-post";
import { PublicPageChrome } from "@vc/content/public-chrome";
import { PublicPostList } from "@vc/content/public-post-list";
import { resolveIndex, resolvePresetId, resolvePresentation, resolveThemeFont } from "@vc/config";
import type { SidebarData } from "@vc/content/public-chrome";
import type { ArticleAuthor } from "@vc/content/presented-post";
import type {
  PublicIndexLoaderData,
  PublicListingContext,
  PublicPostLoaderData,
} from "../server/public-blog";
import { reportAbuseHref, showsPublishedWith } from "../server/public-blog-data";
import { readingTimeMinutes } from "../lib/reading-time";
import { shouldShowUpdatedDate } from "../lib/seo-meta";
import {
  buildResponsiveMediaUrls,
  resolveResponsiveMediaSource,
} from "../lib/media-assets";
import styles from "./public-blog.module.css";

const DEFAULT_LISTING: PublicListingContext = { kind: "index" };
export const PUBLIC_INDEX_PAGE_SIZE = 20;
let highlighterPromise: Promise<CodeHighlighter> | null = null;
// Fences, `::: install` blocks, and `$` math are the only things that need
// Shiki/KaTeX. Everything else renders without loading them at all.
const NEEDS_HIGHLIGHTER = /(?:^|\n) {0,3}(?:```|~~~|:::)|\$/;

/** Loads the code/math highlighter only for posts that use it (imported on demand, once per isolate). */
export function loadPostHighlighter(markdown: string): Promise<CodeHighlighter | null> {
  if (!NEEDS_HIGHLIGHTER.test(markdown)) return Promise.resolve(null);
  highlighterPromise ??= import("@vc/content/highlight").then((m) => m.createCodeHighlighter());
  return highlighterPromise;
}

function publicIndexHref(basePath: string) {
  return basePath || "/";
}

function parseTags(tagsJson: string): string[] {
  try {
    const parsed = JSON.parse(tagsJson) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((tag): tag is string => typeof tag === "string");
  } catch {
    return [];
  }
}

function siteTheme(site: PublicIndexLoaderData["site"]) {
  return {
    accent: site.theme_accent,
    font: site.theme_font,
    mode: site.theme_mode,
    radius: site.theme_radius,
    width: site.theme_width,
    chrome: site.theme_chrome,
    index: site.theme_index,
    header: site.theme_header,
  };
}

/** <html> theme attributes + the font pairing to preload, for Base.astro. */
export function siteDocumentProps(site: PublicIndexLoaderData["site"]) {
  const presetId = resolvePresetId(site.theme);
  return {
    themeAttrs: siteThemeRootAttributes(presetId, siteTheme(site)),
    fontId: resolveThemeFont(site.theme_font, presetId),
  };
}

function sidebarData(basePath: string, source: PublicIndexLoaderData["sidebar"] | null | undefined): SidebarData | null {
  if (!source) return null;
  return {
    recent: source.recent.map((post) => ({ title: post.title, href: `${basePath}/${post.slug}` })),
    tags: source.tags.map((tag) => ({ name: tag.name, count: tag.count, href: `${basePath}/tag/${encodeURIComponent(tag.name)}` })),
  };
}

/** The listing page actually shown for a raw `?page=` value (clamped to the last page). */
export function resolvePublicPage(raw: string | null | undefined, totalPosts: number): number {
  const parsed = /^\d+$/.test(raw ?? "") ? Number(raw) : 1;
  const pageCount = Math.max(1, Math.ceil(totalPosts / PUBLIC_INDEX_PAGE_SIZE));
  return Math.min(Math.max(1, parsed), pageCount);
}

export function requestedPublicPage(raw: string | null | undefined): number {
  const page = /^\d+$/.test(raw ?? "") ? Number(raw) : 1;
  return Number.isSafeInteger(page) && page > 0 ? page : 1;
}

/** Canonical path for a listing page: page 1 is the bare path. */
export function publicPageCanonicalPath(basePath: string, page: number): string {
  return pageHref(basePath, page);
}

function pageHref(base: string, page: number, query?: string) {
  const params = new URLSearchParams();
  if (query) params.set("q", query);
  if (page > 1) params.set("page", String(page));
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

/** Index-page chrome with the footer subscribe block (used by listings and tests). */
export function PublicShell({
  site,
  basePath,
  assetOrigin = "",
  homeHeading = false,
  children,
}: {
  site: PublicIndexLoaderData["site"];
  basePath: string;
  /** Asset host prefix for logo/media URLs (proxied subpath blogs). */
  assetOrigin?: string;
  indexable?: boolean;
  homeHeading?: boolean;
  children: React.ReactNode;
}) {
  const indexHref = publicIndexHref(basePath);
  return (
    <PublicPageChrome
      logoUrl={site.logo_asset_id ? `${assetOrigin}/media-assets/${site.logo_asset_id}` : null}
      navLinks={site.nav_links}
      socialLinks={site.social_links}
      siteName={site.name}
      tagline={site.description}
      homeHref={indexHref}
      homeHeading={homeHeading}
      presetId={site.theme}
      theme={siteTheme(site)}
      feedHref={`${basePath}/feed.xml`}
      subscribeVariant="footer"
      subscribeSiteSlug={site.slug}
      subscribeSettings={site.newsletter_settings}
      publishedWith={showsPublishedWith(site)}
      reportAbuseHref={reportAbuseHref(site)}
    >
      {children}
    </PublicPageChrome>
  );
}

export function PublicBlogIndexView({
  data,
  page = 1,
}: {
  data: PublicIndexLoaderData & { listing?: PublicListingContext };
  page?: number;
}) {
  const { site, posts, basePath } = data;
  const assetOrigin = data.proxied ? data.assetOrigin : "";
  const listing: PublicListingContext = data.listing ?? DEFAULT_LISTING;
  const searchQuery = listing.kind === "search" ? listing.query : "";
  const indexHref = publicIndexHref(basePath);
  const totalPosts = data.totalPosts ?? posts.length;
  const pageCount = Math.max(1, Math.ceil(totalPosts / PUBLIC_INDEX_PAGE_SIZE));
  const current = Math.min(Math.max(1, data.page ?? page), pageCount);
  const visible = data.totalPosts === undefined ? posts.slice((current - 1) * PUBLIC_INDEX_PAGE_SIZE, current * PUBLIC_INDEX_PAGE_SIZE) : posts;
  const listingBase =
    listing.kind === "tag" ? `${basePath}/tag/${encodeURIComponent(listing.tag)}` : indexHref;

  return (
    <PublicPageChrome
      logoUrl={site.logo_asset_id ? `${assetOrigin}/media-assets/${site.logo_asset_id}` : null}
      navLinks={site.nav_links}
      socialLinks={site.social_links}
      siteName={site.name}
      tagline={site.description}
      homeHref={indexHref}
      brandHref={listing.kind === "index" && site.primary_location?.basePath
        ? `https://${site.primary_location.hostname}/`
        : undefined}
      homeHeading={listing.kind === "index"}
      presetId={site.theme}
      theme={siteTheme(site)}
      searchAction={indexHref}
      searchQuery={searchQuery}
      feedHref={`${basePath}/feed.xml`}
      allPostsHref={listing.kind === "index" ? undefined : indexHref}
      modeToggle
      sidebar={sidebarData(basePath, data.sidebar)}
      subscribeVariant="footer"
      subscribeSiteSlug={site.slug}
      subscribeSettings={site.newsletter_settings}
      publishedWith={showsPublishedWith(site)}
      reportAbuseHref={reportAbuseHref(site)}
    >
      {listing.kind === "tag" ? (
        <header className={styles.listingHeader}>
          <h1 className={styles.listingHeading}>Posts tagged {listing.tag}</h1>
          <p className={styles.listingCount}>
            {totalPosts} {totalPosts === 1 ? "post" : "posts"}
          </p>
        </header>
      ) : null}
      {listing.kind === "search" ? (
        <header className={styles.listingHeader}>
          <h1 className={styles.listingHeading}>Results for {listing.query}</h1>
          <p className={styles.listingCount}>
            {posts.length} {posts.length === 1 ? "result" : "results"}
          </p>
        </header>
      ) : null}
      {visible.length > 0 ? (
        <PublicPostList
          variant={resolveIndex(site.theme_index, site.theme)}
          posts={visible.map((post) => {
            const coverMedia = post.cover_asset_id ? buildResponsiveMediaUrls(post.cover_asset_id, assetOrigin) : undefined;
            return {
              id: post.id,
              title: post.title,
              href: `${basePath}/${post.slug}`,
              excerpt: post.excerpt,
              publishedAt: post.published_at,
              tags: parseTags(post.tags_json),
              cover: coverMedia
                ? { src: coverMedia.src, srcSet: coverMedia.srcSet, width: post.cover_asset_width, height: post.cover_asset_height }
                : null,
            };
          })}
        />
      ) : (
        <div className={styles.empty}>
          {listing.kind === "search" ? (
            <>
              <p>Nothing matches “{listing.query}”.</p>
              <a href={indexHref} className={styles.emptyLink}>
                Browse all posts
              </a>
            </>
          ) : (
            <p>No posts yet. Check back soon.</p>
          )}
        </div>
      )}
      {pageCount > 1 ? (
        <nav className={styles.pagination} aria-label="Pagination">
          {current > 1 ? (
            <a href={pageHref(listingBase, current - 1, searchQuery)} className={styles.pageLink} rel="prev">
              ← Newer
            </a>
          ) : (
            <span />
          )}
          <span className={styles.pageStatus}>
            Page {current} of {pageCount}
          </span>
          {current < pageCount ? (
            <a href={pageHref(listingBase, current + 1, searchQuery)} className={styles.pageLink} rel="next">
              Older →
            </a>
          ) : (
            <span />
          )}
        </nav>
      ) : null}
    </PublicPageChrome>
  );
}

function adjacent(basePath: string, post: PublicPostLoaderData["newer"]) {
  return post ? { title: post.title, href: `${basePath}/${post.slug}`, publishedAt: post.publishedAt ?? null } : null;
}

/** Public author line: the owner's public name; the blog's logo when the blog itself is the author. */
function postAuthor(data: PublicPostLoaderData, logoUrl: string | null): ArticleAuthor {
  return { ...data.byline, imageUrl: data.byline.name === data.site.name ? logoUrl : null };
}

export function PublicBlogPostView({ data, highlighter = null }: { data: PublicPostLoaderData; highlighter?: CodeHighlighter | null }) {
  const { site, post, basePath } = data;
  const indexHref = publicIndexHref(basePath);
  const assetOrigin = data.proxied ? data.assetOrigin : "";
  const presetId = resolvePresetId(site.theme);
  const theme = siteTheme(site);
  const { resolved } = resolvePresentation(presetId, post.presentation);
  const linkBaseUrl =
    data.canonicalUrl.startsWith("/preview/") && site.primary_location?.hostname
      ? `https://${site.primary_location.hostname}`
      : data.origin || undefined;
  const renderResult = renderRichContent(post.content_markdown, {
    presetId,
    pageTitle: post.title,
    coverAssetId: post.cover_asset_id,
    baseUrl: linkBaseUrl,
    resolveImage: resolveResponsiveMediaSource,
    highlighter,
    postBasePath: basePath || undefined,
    postSlugs: data.postSlugs,
    assetOrigin: assetOrigin || undefined,
  });
  const coverMedia = post.cover_asset_id
    ? buildResponsiveMediaUrls(post.cover_asset_id, assetOrigin)
    : undefined;
  const showUpdated = shouldShowUpdatedDate(post.real_published_at ?? post.published_at, post.updated_at);
  const logoUrl = site.logo_asset_id ? `${assetOrigin}/media-assets/${site.logo_asset_id}` : null;

  return (
    <PublicPageChrome
      logoUrl={logoUrl}
      navLinks={site.nav_links}
      socialLinks={site.social_links}
      siteName={site.name}
      homeHref={indexHref}
      allPostsHref={indexHref}
      presetId={site.theme}
      theme={theme}
      article
      wide={articleHasToc(resolved, renderResult.outline)}
      layout={resolved.layout}
      modeToggle
      sidebar={sidebarData(basePath, data.sidebar)}
      feedHref={`${basePath}/feed.xml`}
      subscribeVariant="end"
      subscribeSiteSlug={site.slug}
      subscribeSettings={site.newsletter_settings}
      publishedWith={showsPublishedWith(site)}
      reportAbuseHref={reportAbuseHref(site)}
    >
      <PresentedPostArticle
        renderResult={renderResult}
        presetId={presetId}
        presentation={resolved}
        title={post.title}
        excerpt={post.excerpt ?? undefined}
        coverAssetSrc={coverMedia?.src}
        coverAssetAlt={post.cover_asset_alt_text ?? undefined}
        coverAssetWidth={post.cover_asset_width ?? undefined}
        coverAssetHeight={post.cover_asset_height ?? undefined}
        coverAssetSrcSet={coverMedia?.srcSet}
        coverAssetSizes={
          resolved.layout === "feature"
            ? "(max-width: 1008px) calc(100vw - 40px), 1008px"
            : "(max-width: 700px) calc(100vw - 40px), 640px"
        }
        coverAssetLoading={coverMedia ? "eager" : undefined}
        coverAssetFetchPriority={coverMedia ? "high" : undefined}
        publishedAt={post.published_at}
        updatedAt={showUpdated ? post.updated_at : null}
        readingMinutes={readingTimeMinutes(post.content_markdown)}
        tags={parseTags(post.tags_json)}
        basePath={basePath}
        theme={theme}
        author={postAuthor(data, logoUrl)}
        actions={{
          markdownUrl: new URL(`${basePath}/${post.slug}.md`, data.origin).href,
          shareUrl: new URL(data.canonicalUrl, data.origin).href,
        }}
        newer={adjacent(basePath, data.newer)}
        older={adjacent(basePath, data.older)}
      />
    </PublicPageChrome>
  );
}

export function PublicNotFoundView({
  site,
  basePath = "",
  assetOrigin = "",
}: {
  site: PublicIndexLoaderData["site"];
  basePath?: string;
  assetOrigin?: string;
}) {
  const indexHref = publicIndexHref(basePath);
  return (
    <PublicPageChrome
      logoUrl={site.logo_asset_id ? `${assetOrigin}/media-assets/${site.logo_asset_id}` : null}
      navLinks={site.nav_links}
      socialLinks={site.social_links}
      siteName={site.name}
      homeHref={indexHref}
      allPostsHref={indexHref}
      presetId={site.theme}
      theme={siteTheme(site)}
      feedHref={`${basePath}/feed.xml`}
      modeToggle
      publishedWith={showsPublishedWith(site)}
      reportAbuseHref={reportAbuseHref(site)}
    >
      <div className={styles.notFound}>
        <p className={styles.listingEyebrow}>404</p>
        <h1 className={styles.listingHeading}>This page doesn’t exist</h1>
        <p className={styles.notFoundText}>It may have been moved, unpublished, or never existed.</p>
        <a href={indexHref} className={styles.emptyLink}>
          Back to all posts
        </a>
      </div>
    </PublicPageChrome>
  );
}
