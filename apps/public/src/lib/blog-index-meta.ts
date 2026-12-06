export interface BlogIndexIdentity {
  name: string;
  description?: string | null;
  default_seo_title?: string | null;
  default_seo_description?: string | null;
}

export function blogIndexMeta(site: BlogIndexIdentity) {
  return {
    title: site.default_seo_title?.trim() || `Blog | ${site.name}`,
    description:
      site.default_seo_description?.trim() ||
      site.description?.trim() ||
      `Articles and updates from ${site.name}.`,
  };
}
