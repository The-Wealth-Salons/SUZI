import { createFileRoute, Link } from "@tanstack/react-router";
import { trackCta } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { GITHUB_URL } from "@/components/SiteChrome";
import { canonicalLink, jsonLdScript, suziSkillCatalogJsonLd } from "@/lib/seo";

export const Route = createFileRoute("/tools")({
  head: () => ({
    meta: [
      { title: "Free tools — SUZI" },
      {
        name: "description",
        content:
          "SUZI's free tools: downloadable skills and directories anyone can use today, with honest status labels for what is still in development.",
      },
      { property: "og:title", content: "Free tools — SUZI" },
      {
        property: "og:description",
        content:
          "Downloadable SUZI skills and free directories — available now, no account, no cost.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [canonicalLink("/tools")],
    scripts: [jsonLdScript(suziSkillCatalogJsonLd())],
  }),
  component: Tools,
});

const SKILL_DOWNLOAD_URL =
  "https://github.com/The-Wealth-Salons/SUZI/releases/download/v0.1.0/suzi-skill-resource.extract.v1-v0.1.0.zip";
const SKILL_RELEASE_URL = "https://github.com/The-Wealth-Salons/SUZI/releases/tag/v0.1.0";
const SKILL_GUIDE_URL =
  "https://github.com/The-Wealth-Salons/SUZI/blob/main/skills/resource.extract.v1/SKILL.md";
const SKILLS_INDEX_URL = "https://github.com/The-Wealth-Salons/SUZI/tree/main/skills";

type ToolStatus = "Available now" | "In development" | "Planned";

type Tool = {
  id: string;
  name: string;
  status: ToolStatus;
  meta: string;
  d: string;
  detail?: string;
};

const AVAILABLE: Tool[] = [
  {
    id: "tools_resource_extract",
    name: "resource.extract.v1",
    status: "Available now",
    meta: "Downloadable skill · v0.1.0 · Free",
    d: "A downloadable SUZI skill that turns a community-resource document — a career center, a benefits program, a food pantry — into structured fields. Every value carries a verbatim quote from the source with its exact character span; anything the text does not state comes back as unknown, with a reason. A result whose quotes do not resolve exactly is rejected — never repaired, never guessed.",
    detail:
      "Runs offline on a bundled sample — no model, no keys. For live extraction, point it at any OpenAI-compatible endpoint you control. The same folder drops into The Brain Console unchanged.",
  },
  {
    id: "tools_groundwork",
    name: "Groundwork",
    status: "Available now",
    meta: "Free directory · Free to use",
    d: "A free directory that helps people find local resources and practical next steps — the kind of directory resource.extract.v1 is built to keep accurate. Groundwork is an ecosystem product from The Wealth Salons; SUZI's skills are built to support directories like it.",
  },
];

const COMING: Tool[] = [
  {
    id: "tools_more_skills",
    name: "More document-type skills",
    status: "In development",
    meta: "Downloadable skills · Same format",
    d: "Further SUZI skills in the same format — benefits, housing, food, work — mined from real community records, starting with the Chingona Community's records. Each ships only when its contract is proven, the same bar resource.extract.v1 had to clear.",
  },
  {
    id: "tools_pinq_model",
    name: "pinq",
    status: "In development",
    meta: "Research · Not an available model",
    d: "pinq is SUZI's early human-intelligence research — a future model SUZI intends to own, not an available trained model. The live-extraction model for SUZI skills was selected by a measured bake-off of free candidates — qwen2.5:7b, running locally via Ollama — and its gold-set scorecard evaluation is still being completed; results will be published when they exist. Until then, the skills are bring-your-own-endpoint.",
  },
  {
    id: "tools_connect",
    name: "SUZI Connect",
    status: "Planned",
    meta: "Public tool · Not available yet",
    d: "SUZI Connect is planned as a public tool for working with trusted community data. It is not available yet, and there is nothing to sign up for today — the downloadable skills above are SUZI's first usable things.",
  },
];

const wrap = "mx-auto max-w-[1440px] px-6 sm:px-12 lg:px-32";

const linkCls =
  "inline-block text-sm font-medium underline decoration-gold underline-offset-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

function StatusLine({ t }: { t: Tool }) {
  return (
    <p className="eyebrow !text-gold">
      {t.status} · {t.meta}
    </p>
  );
}

function Tools() {
  return (
    <div>
      <section className={`${wrap} py-16 lg:py-24`}>
        <p className="eyebrow mb-6">Free tools</p>
        <h1 className="max-w-3xl text-5xl leading-[1.02] sm:text-6xl">Tools you can use today.</h1>
        <p className="mt-8 max-w-xl text-lg leading-relaxed text-muted-foreground">
          SUZI's free tools are downloadable skills and directories — no account, no cost, nothing
          to sign up for. Each entry says plainly whether it is available now or still in
          development.
        </p>
      </section>

      <section aria-labelledby="available-h" className={`${wrap} border-t py-20`}>
        <h2 id="available-h" className="text-4xl sm:text-5xl">
          Available now
        </h2>
        <ul className="mt-10 divide-y border-y">
          {AVAILABLE.map((t) => (
            <li key={t.id} className="py-10">
              <StatusLine t={t} />
              <h3 className="mt-3 text-2xl sm:text-3xl">{t.name}</h3>
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{t.d}</p>
              {t.detail ? (
                <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">
                  {t.detail}
                </p>
              ) : null}
              {t.id === "tools_resource_extract" ? (
                <div className="mt-6 flex flex-wrap items-center gap-6">
                  <Button asChild size="lg">
                    <a
                      href={SKILL_DOWNLOAD_URL}
                      onClick={() => trackCta("skill_download", "tools_catalog", "download")}
                    >
                      Download the skill (.zip)
                    </a>
                  </Button>
                  <a
                    href={SKILL_GUIDE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackCta("skill_guide", "tools_catalog", "external")}
                    className={linkCls}
                  >
                    Read the skill guide →<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                  <a
                    href={SKILL_RELEASE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => trackCta("skill_release", "tools_catalog", "external")}
                    className={linkCls}
                  >
                    Release notes →<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </div>
              ) : (
                <a
                  href="https://groundwork.trylumenfolk.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackCta(t.id, "tools_catalog", "external")}
                  className={`${linkCls} mt-5`}
                >
                  Explore Groundwork →<span className="sr-only"> (opens in a new tab)</span>
                </a>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="coming-h" className={`${wrap} border-t py-20`}>
        <h2 id="coming-h" className="text-4xl sm:text-5xl">
          In development
        </h2>
        <p className="mt-6 max-w-xl text-sm leading-relaxed text-muted-foreground">
          These are real work in progress, listed so the roadmap is public — not products you can
          use yet. Nothing here has a download or a signup.
        </p>
        <ul className="mt-10 divide-y border-y">
          {COMING.map((t) => (
            <li key={t.id} className="py-10">
              <StatusLine t={t} />
              <h3 className="mt-3 text-2xl sm:text-3xl">{t.name}</h3>
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{t.d}</p>
              {t.id === "tools_more_skills" ? (
                <a
                  href={SKILLS_INDEX_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => trackCta(t.id, "tools_coming", "external")}
                  className={`${linkCls} mt-5`}
                >
                  See the skills index on GitHub →
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
              ) : null}
              {t.id === "tools_pinq_model" ? (
                <Link
                  to="/pinq"
                  onClick={() => trackCta(t.id, "tools_coming", "internal")}
                  className={`${linkCls} mt-5`}
                >
                  About pinq →
                </Link>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-primary text-primary-foreground">
        <div
          className={`${wrap} flex flex-col items-start justify-between gap-8 py-16 sm:flex-row sm:items-center`}
        >
          <div>
            <h2 className="text-4xl">Open by design.</h2>
            <p className="mt-3 max-w-xl text-sm opacity-80">
              Every SUZI skill is free, self-contained, and contract-first: download the folder,
              read exactly what it does, run it on your own machine. The source for everything on
              this page lives in the open on GitHub.
            </p>
          </div>
          <Button asChild size="lg" variant="secondary">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackCta("explore_github", "tools_band", "github")}
            >
              Explore on GitHub
            </a>
          </Button>
        </div>
      </section>
    </div>
  );
}

