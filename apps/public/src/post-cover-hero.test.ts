import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { PublicPostLoaderData } from "./server/public-blog";
import type { SiteRow } from "./server/public-blog-data";
import { PublicBlogPostView } from "./components/PublicBlogPages";
import { resolvePublicByline } from "./lib/byline";

const site = {
  id: "site-1",
  workspace_id: "workspace-1",
  name: "Site One",
  slug: "site-1",
  theme: "minimal",
  theme_accent: null,
  theme_font: null,
  theme_mode: "light",
  theme_radius: null,
  theme_width: null,
  theme_chrome: null,
  theme_index: null,
  theme_header: null,
  byline_name: null,
  show_agent_credit: true,
  description: null,
  default_seo_title: null,
  default_seo_description: null,
  default_social_asset_id: null,
  default_social_asset_mime_type: null,
  default_social_asset_width: null,
  default_social_asset_height: null,
  default_social_asset_alt_text: null,
  billing_status: null,
  current_period_end: null,
  published_count: 1,
  effective_entitlement: {
    effective: false,
    access: "hosted_free",
    activeSources: [],
    effectiveUntil: null,
    polar: { status: null, currentPeriodEnd: null, active: false },
    managedSponsorship: { status: null, expiresAt: null, active: false, revokedAt: null },
    claim: null,
    servingAllowed: false,
    servingPaused: false,
  },
  suspended: false,
} satisfies SiteRow;

const post = {
  id: "post-1",
  title: "Hello",
  slug: "hello",
  excerpt: null,
  content_markdown: "# Hello\n\n![Cover](https://app.vibecms.dev/media-assets/cover-1)\n\nA post.\n\n![Cover later](/media-assets/cover-1)",
  cover_asset_id: "cover-1",
  cover_asset_mime_type: null,
  cover_asset_width: null,
  cover_asset_height: null,
  cover_asset_alt_text: "Cover",
  published_at: 1_700_000_000,
  updated_at: 1_700_000_000,
  seo_title: null,
  seo_description: null,
  canonical_url: null,
  tags_json: "[]",
  presentation_json: null,
  presentation: null,
  published_by_agent: false,
};


describe("published post with a cover", () => {
  it("shows the cover once as the hero, not again at the top of the body", () => {
    const markup = renderToStaticMarkup(
      createElement(PublicBlogPostView, {
        data: {
          site,
          post,
          basePath: "",
          canonicalUrl: "/hello",
          origin: "https://site-1.basedui.dev",
          indexable: true,
          cacheTags: [],
          sidebar: { recent: [], tags: [] },
          byline: { name: "Site One" },
        } satisfies PublicPostLoaderData,
      }),
    );
    const sources = [...markup.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((match) => match[1]);

    expect(sources.filter((source) => source === "/media-assets/cover-1")).toHaveLength(2);
    expect(markup).not.toContain("app.vibecms.dev/media-assets/cover-1");
    expect(markup).toContain("A post.");
  });
});

describe("article author line", () => {
  const renderWithByline = (byline_name: string | null) => {
    const siteWithByline = { ...site, byline_name };
    return renderToStaticMarkup(
      createElement(PublicBlogPostView, {
        data: {
          site: siteWithByline,
          post,
          basePath: "",
          canonicalUrl: "/hello",
          origin: "https://site-1.basedui.dev",
          indexable: true,
          cacheTags: [],
          sidebar: { recent: [], tags: [] },
          byline: resolvePublicByline(siteWithByline, post),
        } satisfies PublicPostLoaderData,
      }),
    );
  };

  it("renders no author block or avatar when no real person is named", () => {
    const markup = renderWithByline(null);
    expect(markup).not.toMatch(/class="[^"]*authorLine/);
    expect(markup).not.toMatch(/class="[^"]*avatar/);
    expect(markup).toContain("min read");
  });

  it("renders the author block for a real person's name", () => {
    const markup = renderWithByline("Ada Lovelace");
    expect(markup).toMatch(/class="[^"]*authorLine/);
    expect(markup).toContain("Ada Lovelace");
  });
});
