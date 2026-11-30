import { defineConfig } from "astro/config";
import cloudflare from "@astrojs/cloudflare";
import preact from "@astrojs/preact";

const BUILD_STAMP = Date.now().toString(36);

export default defineConfig({
  site: "https://rkgx.cc",
  output: "server",
  prefetch: {
    prefetchAll: false,
    defaultStrategy: "hover",
  },
  adapter: cloudflare({
    platformProxy: {
      enabled: true,
    },
    imageService: "passthrough",
  }),
  integrations: [preact()],
  vite: {
    define: {
      __RKGX_BUILD_STAMP__: JSON.stringify(BUILD_STAMP),
    },
  },
  security: {
    checkOrigin: true,
  },
});
