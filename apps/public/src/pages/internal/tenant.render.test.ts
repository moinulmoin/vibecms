import { describe, expect, it, vi } from "vitest";
import { experimental_AstroContainer as AstroContainer } from "astro/container";
import reactRenderer from "@astrojs/react/server.js";
import Tenant from "./tenant.astro";
import { buildOgCardModel, ogCardVersion } from "../../lib/og-card";
import type { PublicIndexLoaderData } from "../../server/public-blog";

const { loadIndex } = vi.hoisted(() => ({ loadIndex: vi.fn() }));
vi.mock("../../server/public-blog", async (original) => ({
  ...await original<typeof import("../../server/public-blog")>(),
  loadPublicIndexByHost: loadIndex,
}));
vi.mock("../../server/runtime", () => ({
  publicDb: () => ({}),
  publicRuntimeEnv: () => ({ generatedCards: true }),
}));
vi.mock("../../lib/internal-root", () => ({ isDirectInternalRootHit: () => false }));

function indexData(name: string, hostname: string): PublicIndexLoaderData {
  return {
    site: {
      id: "site-index-test",
      slug: "index-test",
      name,
      description: null,
      theme: "minimal",
      theme_accent: "teal",
      theme_font: "sans",
      theme_mode: "system",
      nav_links: [],
      effective_entitlement: { access: "hosted_paid" },
      primary_location: { type: "subpath", hostname, basePath: "/blog" },
    },
    posts: [],
    basePath: "/blog",
    indexable: true,
    listing: { kind: "index" },
  } as unknown as PublicIndexLoaderData;
}

async function renderIndex(data: PublicIndexLoaderData) {
  loadIndex.mockResolvedValue(data);
  const container = await AstroContainer.create();
  container.addServerRenderer({ name: "@astrojs/react", renderer: reactRenderer });
  return container.renderToString(Tenant, {
    partial: false,
    request: new Request(`https://${data.site.primary_location!.hostname}/blog`),
    locals: {
      runtime: { env: {} as Env },
      publicLocation: {
        origin: `https://${data.site.primary_location!.hostname}`,
        basePath: data.basePath,
        assetOrigin: "https://blogs.vibecms.test",
        proxied: true,
      },
    },
  });
}

function expectMetadata(html: string, title: string, description: string) {
  expect(html).toContain(`<title>${title}</title>`);
  expect(html).toContain(`name="description" content="${description}"`);
  expect(html).toContain(`property="og:title" content="${title}"`);
  expect(html).toContain(`property="og:description" content="${description}"`);
  expect(html).toContain(`name="twitter:title" content="${title}"`);
  expect(html).toContain(`name="twitter:description" content="${description}"`);
}

describe("hosted tenant index document", () => {
  it.each([
    ["AutoSEOPilot", "autoseopilot.com"],
    ["VoiceTypr", "voicetypr.com"],
    ["Field Notes", "fieldnotes.test"],
  ])("renders useful defaults and a reachable main-site link for %s", async (name, hostname) => {
    const data = indexData(name, hostname);
    const html = await renderIndex(data);
    expectMetadata(html, `Blog | ${name}`, `Articles and updates from ${name}.`);
    expect(html).toMatch(new RegExp(`<a href="https://${hostname.replaceAll(".", "\\.")}/"[^>]*>${name}</a>`));
    expect(html).toContain(`rel="canonical" href="https://${hostname}/blog"`);
    expect(html).toContain('name="twitter:card" content="summary_large_image"');
    expect(html).toContain('property="og:image" content="https://blogs.vibecms.test/og.png?v=');
    const card = buildOgCardModel(data.site, null, `${hostname}/blog`);
    expect(card.title).toBe(`Blog | ${name}`);
    expect(card.description).toBe(`Articles and updates from ${name}.`);
  });

  it("honors SEO settings, share assets and configured main-site navigation", async () => {
    const data = indexData("Field Notes", "fieldnotes.test");
    data.site.description = "Independent essays.";
    data.site.default_seo_title = "Notes from the field";
    data.site.default_seo_description = "Practical essays for curious readers.";
    data.site.default_social_asset_id = "social-card";
    data.site.nav_links = [{ label: "Home", url: "https://fieldnotes.test/" }];
    const html = await renderIndex(data);
    expectMetadata(html, "Notes from the field", "Practical essays for curious readers.");
    expect(html).toMatch(/<a href="https:\/\/fieldnotes.test\/"[^>]*>Home<\/a>/);
    expect(html).toMatch(/<a href="\/blog"[^>]*>All posts<\/a>/);
    expect(html).toContain('property="og:image" content="https://blogs.vibecms.test/media-assets/social-card"');
    const originalVersion = ogCardVersion(data.site, null, "fieldnotes.test/blog");
    const card = buildOgCardModel(data.site, null, "fieldnotes.test/blog");
    expect(card.title).toBe("Notes from the field");
    expect(card.description).toBe("Practical essays for curious readers.");
    data.site.default_seo_title = "New notes";
    expect(ogCardVersion(data.site, null, "fieldnotes.test/blog")).not.toBe(originalVersion);
  });

  it("uses the publication description when SEO settings are blank", async () => {
    const data = indexData("Field Notes", "fieldnotes.test");
    data.site.default_seo_title = " ";
    data.site.default_seo_description = " ";
    data.site.description = "Independent essays.";
    expectMetadata(await renderIndex(data), "Blog | Field Notes", "Independent essays.");
  });

  it("does not invent a parent website for a standalone blog", async () => {
    const data = indexData("Field Notes", "fieldnotes.test");
    data.basePath = "";
    data.site.primary_location = { type: "custom", hostname: "fieldnotes.test", basePath: "" };
    const html = await renderIndex(data);
    expect(html).toMatch(/<a href="\/"[^>]*>Field Notes<\/a>/);
  });

  it("keeps sidebar navigation on the blog when its brand links to the main site", async () => {
    const data = indexData("Field Notes", "fieldnotes.test");
    data.site.theme_chrome = "sidebar";
    const html = await renderIndex(data);
    expect(html).toMatch(/<a href="https:\/\/fieldnotes.test\/"[^>]*>Field Notes<\/a>/);
    expect(html).toMatch(/<a href="\/blog"[^>]*>All posts<\/a>/);
  });
});
