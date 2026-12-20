/**
 * SUZI Labs launch-surface SEO helpers (AEO/GEO/SEO program item 2.5).
 *
 * Structured data here mirrors visible page content only: the
 * Organization is the one named across the site, and the tool catalog
 * ItemList lists exactly the shipped skills in `skills/README.md`
 * (v0.1.0) that the /tools page presents. Nothing in development or
 * planned is marked up as an available product.
 */

export const SUZI_BASE_URL = "https://suzilabs.com";

export const SUZI_DESCRIPTION =
  "SUZI is the nonprofit technology arm of The Wealth Salons, building human-intelligence technology grounded in lived experience.";

export function suziOrganizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: "SUZI",
    url: `${SUZI_BASE_URL}/`,
    description: SUZI_DESCRIPTION,
    parentOrganization: {
      "@type": "Organization",
      name: "The Wealth Salons",
      url: "https://thewealthsalons.com",
    },
  };
}

export function suziWebSiteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: "SUZI",
    url: `${SUZI_BASE_URL}/`,
    description: SUZI_DESCRIPTION,
    publisher: { "@type": "Organization", name: "SUZI" },
  };
}

export type SuziSkill = { id: string; name: string; description: string };

/** The shipped skill catalog (skills/README.md, v0.1.0). */
export const SUZI_SKILLS: SuziSkill[] = [
  {
    id: "resource.extract.v1",
    name: "resource.extract.v1",
    description: "Evidence-quoted structured extraction from community-resource documents",
  },
  {
    id: "event.extract.v1",
    name: "event.extract.v1",
    description: "Evidence-quoted structured extraction from event flyers and announcements",
  },
  {
    id: "roster.extract.v1",
    name: "roster.extract.v1",
    description: "Clean attendee records from event and meeting rosters, evidence-quoted",
  },
  {
    id: "impact.extract.v1",
    name: "impact.extract.v1",
    description: "Structured impact metrics with source quotes from annual impact reports",
  },
];

export function suziSkillCatalogJsonLd() {
  return {
    "@context": "https://schema.org",
    "@type": "ItemList",
    name: "SUZI downloadable skills",
    url: `${SUZI_BASE_URL}/tools`,
    numberOfItems: SUZI_SKILLS.length,
    itemListElement: SUZI_SKILLS.map((skill, i) => ({
      "@type": "ListItem",
      position: i + 1,
      item: {
        "@type": "SoftwareApplication",
        name: skill.name,
        description: skill.description,
        applicationCategory: "BusinessApplication",
        operatingSystem: "Cross-platform",
        url: `https://github.com/The-Wealth-Salons/SUZI/blob/main/skills/${skill.id}/SKILL.md`,
        offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
      },
    })),
  };
}

export function canonicalLink(path: string) {
  return { rel: "canonical", href: `${SUZI_BASE_URL}${path}` };
}

export function jsonLdScript(data: unknown) {
  return { type: "application/ld+json", children: JSON.stringify(data) };
}
