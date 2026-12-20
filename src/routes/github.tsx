import { createFileRoute, Link } from "@tanstack/react-router";
import { trackCta } from "@/lib/analytics";
import { Button } from "@/components/ui/button";
import { GITHUB_URL } from "@/components/SiteChrome";
import { canonicalLink } from "@/lib/seo";

export const Route = createFileRoute("/github")({
  head: () => ({
    meta: [
      { title: "Open source — SUZI on GitHub" },
      {
        name: "description",
        content:
          "SUZI is built in the open: the code, the task contracts, the downloadable skills and the releases live in SUZI's public GitHub repository.",
      },
      { property: "og:title", content: "Open source — SUZI on GitHub" },
      {
        property: "og:description",
        content:
          "The repository is SUZI's canonical home — code, contracts, skills catalog and downloads.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
    links: [canonicalLink("/github")],
  }),
  component: Github,
});

const RELEASES_URL = "https://github.com/The-Wealth-Salons/SUZI/releases";
const RELEASE_V010_URL = "https://github.com/The-Wealth-Salons/SUZI/releases/tag/v0.1.0";
const SKILL_DOWNLOAD_URL =
  "https://github.com/The-Wealth-Salons/SUZI/releases/download/v0.1.0/suzi-skill-resource.extract.v1-v0.1.0.zip";
const README_URL = "https://github.com/The-Wealth-Salons/SUZI#readme";
const SKILLS_INDEX_URL = "https://github.com/The-Wealth-Salons/SUZI/tree/main/skills";

const wrap = "mx-auto max-w-[1440px] px-6 sm:px-12 lg:px-32";

const linkCls =
  "inline-block text-sm font-medium underline decoration-gold underline-offset-8 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";

type OutRoute = {
  id: string;
  name: string;
  meta: string;
  d: string;
  href: string;
  cta: string;
};

const OUT_ROUTES: OutRoute[] = [
  {
    id: "github_repo",
    name: "The repository",
    meta: "Code · Contracts · Tests",
    d: "The canonical home of the whole effort: the resource.extract.v1 task contract and its implementation, the pinned prompt package, and the deterministic test suite. If it is not in the repository, it is not shipped.",
    href: GITHUB_URL,
    cta: "Open the repository →",
  },
  {
    id: "github_releases",
    name: "Releases & downloads",
    meta: "v0.1.0 · First usable release",
    d: "SUZI's releases page carries the shipped skill as a direct download: suzi-skill-resource.extract.v1-v0.1.0.zip, from the v0.1.0 release. No account, no cost — download the folder, read exactly what it does, run it on your own machine.",
    href: RELEASES_URL,
    cta: "Go to releases →",
  },
  {
    id: "github_catalog",
    name: "The catalog, in the README",
    meta: "Catalog of record · Skills index",
    d: "The repository README is the catalog of record: what SUZI is, how resource.extract.v1 works, how to run the demo offline, and how a real model plugs in. The skills index lists every downloadable skill package as it ships.",
    href: README_URL,
    cta: "Read the README →",
  },
];

function Github() {
  return (
    <div>
      <section className={`${wrap} py-16 lg:py-24`}>
        <p className="eyebrow mb-6">Open source</p>
        <h1 className="max-w-3xl text-5xl leading-[1.02] sm:text-6xl">
          Built in the open, on GitHub.
        </h1>
        <p className="mt-8 max-w-xl text-lg leading-relaxed text-muted-foreground">
          SUZI is human-centered, open-source AI infrastructure — and the proof is not this page.
          The code, the contracts, the skills and the releases live in SUZI's public GitHub
          repository. This page is the map; the repository is the work.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-6">
          <Button asChild size="lg">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackCta("explore_github", "github_hero", "github")}
            >
              Explore on GitHub
            </a>
          </Button>
          <a
            href={SKILL_DOWNLOAD_URL}
            onClick={() => trackCta("skill_download", "github_hero", "download")}
            className={linkCls}
          >
            Download the v0.1.0 skill (.zip)
          </a>
        </div>
      </section>

      <section aria-labelledby="what-h" className={`${wrap} border-t py-20`}>
        <h2 id="what-h" className="text-4xl sm:text-5xl">
          What SUZI is
        </h2>
        <div className="mt-8 max-w-3xl space-y-6 text-sm leading-relaxed text-muted-foreground">
          <p>
            SUZI builds AI infrastructure that turns community knowledge — the resources, programs
            and know-how people actually rely on — into structured, trustworthy data. Its first
            usable thing is a downloadable skill,{" "}
            <span className="text-foreground">resource.extract.v1</span>: it reads a
            community-resource document and returns structured fields, every value backed by a
            verbatim quote from the source with its exact character span. The model is instructed to
            return unknown with a reason when the text leaves a value unstated. The validator
            rejects results whose quotes do not resolve exactly.
          </p>
          <p>
            <span className="text-foreground">pinq</span> is the model SUZI intends to build on this
            work — early, human-intelligence research, not an available trained model. Which model
            serves pinq was selected by a measured bake-off of free candidates against the
            resource.extract.v1 contract — qwen2.5:7b, running locally via Ollama, is the only
            candidate to complete a case end-to-end. Its gold-set scorecard evaluation is still
            being completed; the results will be published when they exist. Until then, the skills
            are bring-your-own-endpoint and nothing is deployed as a service.{" "}
            <Link
              to="/pinq"
              onClick={() => trackCta("github_pinq", "github_what", "internal")}
              className={linkCls}
            >
              About pinq →
            </Link>
          </p>
        </div>
      </section>

      <section aria-labelledby="catalog-h" className={`${wrap} border-t py-20`}>
        <h2 id="catalog-h" className="text-4xl sm:text-5xl">
          The skills catalog, in brief
        </h2>
        <p className="mt-6 max-w-xl text-sm leading-relaxed text-muted-foreground">
          One skill has shipped; the catalog grows skill by skill, and each ships only when its
          contract is proven. The full, current catalog always lives in the repository — this is the
          summary.
        </p>
        <ul className="mt-10 divide-y border-y">
          <li className="py-10">
            <p className="eyebrow !text-gold">Available now · Downloadable skill · v0.1.0 · Free</p>
            <h3 className="mt-3 text-2xl sm:text-3xl">resource.extract.v1</h3>
            <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">
              Turns a community-resource document — a career center, a benefits program, a food
              pantry — into structured fields with verbatim evidence for every value. Runs offline
              on a bundled sample with no model and no keys; for live extraction, point it at any
              OpenAI-compatible endpoint you control. The same folder drops into The Brain Console
              unchanged.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-6">
              <a
                href={RELEASE_V010_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackCta("skill_release", "github_catalog", "external")}
                className={linkCls}
              >
                v0.1.0 release notes →<span className="sr-only"> (opens in a new tab)</span>
              </a>
              <a
                href={SKILLS_INDEX_URL}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackCta("skills_index", "github_catalog", "external")}
                className={linkCls}
              >
                Skills index on GitHub →<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </div>
          </li>
        </ul>
      </section>

      <section aria-labelledby="go-h" className={`${wrap} border-t py-20`}>
        <h2 id="go-h" className="text-4xl sm:text-5xl">
          Go to GitHub
        </h2>
        <ul className="mt-10 divide-y border-y">
          {OUT_ROUTES.map((r) => (
            <li key={r.id} className="py-10">
              <p className="eyebrow !text-gold">{r.meta}</p>
              <h3 className="mt-3 text-2xl sm:text-3xl">{r.name}</h3>
              <p className="mt-3 max-w-3xl text-sm leading-relaxed text-muted-foreground">{r.d}</p>
              <a
                href={r.href}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => trackCta(r.id, "github_routes", "external")}
                className={`${linkCls} mt-5`}
              >
                {r.cta}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          ))}
        </ul>
      </section>

      <section className="bg-primary text-primary-foreground">
        <div
          className={`${wrap} flex flex-col items-start justify-between gap-8 py-16 sm:flex-row sm:items-center`}
        >
          <div>
            <h2 className="text-4xl">The site is the brochure. GitHub is the workshop.</h2>
            <p className="mt-3 max-w-xl text-sm opacity-80">
              Every SUZI skill is free, self-contained, and contract-first. Read the source, run the
              tests, check the receipts — it is all there, in the open.
            </p>
          </div>
          <Button asChild size="lg" variant="secondary">
            <a
              href={GITHUB_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => trackCta("explore_github", "github_band", "github")}
            >
              Explore on GitHub
            </a>
          </Button>
        </div>
      </section>
    </div>
  );
}

