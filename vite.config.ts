// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import path from "node:path";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { sentryTanstackStart } from "@sentry/tanstackstart-react/vite";

const sentryAuthToken = process.env["SENTRY_AUTH_TOKEN"];

export default defineConfig({
  tanstackStart: {
    client: { entry: "client" },
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    plugins: [
      sentryTanstackStart({
        org: "the-wealth-salons",
        project: "suzi",
        ...(sentryAuthToken ? { authToken: sentryAuthToken } : {}),
        silent: !sentryAuthToken,
        sourcemaps: {
          disable: !sentryAuthToken,
        },
      }),
    ],
    resolve: {
      // Exact-match only: htmlparser2 needs its nested entities v7 subpaths (e.g. "entities/decode").
      alias: [
        {
          find: /^entities\/lib\/decode\.js$/,
          replacement: path.resolve(__dirname, "node_modules/entities/lib/decode.js"),
        },
        {
          find: /^entities\/lib\/encode\.js$/,
          replacement: path.resolve(__dirname, "node_modules/entities/lib/encode.js"),
        },
      ],
    },
  },
});
