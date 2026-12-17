// @ts-check
import process from "node:process";
import { defineConfig, envField } from "astro/config";

import react from "@astrojs/react";
import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import cloudflare from "@astrojs/cloudflare";
import sentry from "@sentry/astro/integration";

// https://astro.build/config
export default defineConfig({
  site: "https://mo-web.malpiszon.workers.dev",
  output: "server",
  // Auth uses Supabase cookies, not Astro sessions; disabling stops the Cloudflare adapter from requiring a SESSION KV binding.
  session: false,
  // Default, pinned on purpose: the cookie-session JSON routes (`readJsonRequest`: /api/plans/*, /api/ratings)
  // parse JSON whatever the Content-Type, so this origin check is what stops cross-site text/plain form posts (CSRF).
  security: { checkOrigin: true },
  integrations: [
    react(),
    sitemap(),
    // Browser only: the server SDK sends through Node's HTTP transport, which silently loses events on Workers (`@sentry/cloudflare` covers the Worker, see src/worker.ts).
    // Source maps are generated, uploaded and deleted from dist only when the deploy job provides SENTRY_AUTH_TOKEN.
    sentry({
      enabled: { client: true, server: false },
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      authToken: process.env.SENTRY_AUTH_TOKEN,
      release: { name: process.env.SENTRY_RELEASE },
      // `disable` is deprecated, but in @sentry/astro 11.27 only it skips the Sentry Vite plugin entirely; `upload: false` and
      // `injectDebugIds: false` still run the plugin and generate hidden source maps in tokenless builds. Revisit when bumping Sentry.
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      sourcemaps: { disable: !process.env.SENTRY_AUTH_TOKEN },
      // A failed upload fails the build instead of shipping unreadable stack traces.
      errorHandler: (err) => {
        throw err;
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
    // Dev server only: lets MO running in Docker deliver to http://host.docker.internal:4321.
    server: {
      allowedHosts: ["host.docker.internal"],
    },
  },
  adapter: cloudflare(),
  env: {
    schema: {
      SUPABASE_URL: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      SUPABASE_SERVICE_ROLE_KEY: envField.string({ context: "server", access: "secret", optional: true }),
      MO_INGEST_TOKEN: envField.string({ context: "server", access: "secret", optional: true }),
    },
  },
});
