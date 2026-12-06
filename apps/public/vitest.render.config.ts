import { getViteConfig } from "astro/config";
import react from "@astrojs/react";
import { defineConfig } from "vitest/config";

export default getViteConfig(defineConfig({
  envDir: false,
  test: {
    include: ["src/**/*.render.test.ts", "src/lib/og-card.test.ts"],
    environment: "node",
    server: { deps: { inline: ["@astrojs/react"] } },
  },
}), {
  configFile: false,
  integrations: [react()],
  vite: { envDir: false },
});
