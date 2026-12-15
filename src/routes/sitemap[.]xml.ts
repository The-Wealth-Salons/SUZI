import { createFileRoute } from "@tanstack/react-router";
import type {} from "@tanstack/react-start";
import { SUZI_BASE_URL } from "@/lib/seo";

// Generated from the app's real public route inventory (src/routes/):
// /, /tools, /pinq, /privacy, /github. The lovable email endpoints under
// src/routes/lovable/* are machine endpoints, not pages, and never appear
// here.
const ENTRIES: { path: string; changefreq?: string; priority?: string }[] = [
  { path: "/", changefreq: "weekly", priority: "1.0" },
  { path: "/tools", changefreq: "weekly", priority: "0.9" },
  { path: "/pinq", changefreq: "monthly", priority: "0.7" },
  { path: "/github", changefreq: "monthly", priority: "0.6" },
  { path: "/privacy", changefreq: "yearly", priority: "0.3" },
];

export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: async () => {
        const urls = ENTRIES.map(
          (e) =>
            `  <url>\n    <loc>${SUZI_BASE_URL}${e.path}</loc>\n` +
            (e.changefreq ? `    <changefreq>${e.changefreq}</changefreq>\n` : "") +
            (e.priority ? `    <priority>${e.priority}</priority>\n` : "") +
            `  </url>`,
        ).join("\n");
        const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>`;
        return new Response(xml, {
          headers: {
            "Content-Type": "application/xml",
            "Cache-Control": "public, max-age=3600",
          },
        });
      },
    },
  },
});
