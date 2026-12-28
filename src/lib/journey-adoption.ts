import { createElement as h, type ReactNode } from "react";
import * as rules from "./gtm-adoption.ts";

// Projection only. The host must authorize access before reading records.
const screens = {
  item1: { label: "Sample walkthrough", held: false, rules: { readingView: rules.readingView } },
  item3: { label: "Source evidence", held: false, rules: { highlight: rules.highlight } },
  item4: { label: "Verification sheet", held: false, rules: { checklist: rules.checklist } },
  item5: { label: "Example limits", held: false, rules: { exampleCard: rules.exampleCard } },
  item6: {
    label: "Version comparison",
    held: false,
    rules: { compareSamples: rules.compareSamples },
  },
} as const;
export type Step = keyof typeof screens;
type Context = { revision: string; scope: string; permitted: boolean };
type Surface = "web" | "mobile";
type View = Context & {
  step: Step;
  surface: Surface;
  phase: "loading" | "empty" | "error" | "ready";
};
type Operations<S extends Step> = (typeof screens)[S]["rules"];
type Props<S extends Step> = {
  view: View & { step: S };
  current: Context;
  render: (operations: Operations<S>) => ReactNode;
  retry: () => void;
  back: () => void;
};

// A stale preview must never render cached details after an account or data change.
function state(view: View, current: Context) {
  if (!Object.hasOwn(screens, view.step) || screens[view.step].held) return "blocked";
  if (
    current.permitted !== true ||
    view.permitted !== true ||
    !current.scope?.trim() ||
    current.scope !== view.scope
  )
    return "blocked";
  if (!current.revision?.trim() || current.revision !== view.revision) return "stale";
  if (view.surface !== "web" && view.surface !== "mobile") return "blocked";
  return view.phase;
}
export function JourneyPanel<S extends Step>({ view, current, render, retry, back }: Props<S>) {
  const status = state(view, current);
  const label = status === "blocked" ? "Unavailable" : screens[view.step].label;
  const action = (text: string, onClick: () => void) =>
    h("button", { type: "button", onClick }, text);
  const backButton = action(view.surface === "mobile" ? "Back" : "Return", back);
  let body: ReactNode;
  switch (status) {
    case "ready":
      body = render(screens[view.step].rules);
      break;
    case "loading":
      body = h("p", { role: "status" }, "Loading…");
      break;
    case "empty":
      body = h("p", { role: "status" }, "Nothing available here yet.");
      break;
    case "error":
    case "stale":
      body = h(
        "div",
        { role: "alert" },
        status === "stale" ? "This view has changed." : "Could not load this view.",
        action("Try again", retry),
      );
      break;
    default:
      body = h("p", { role: "status" }, "This step is unavailable.");
  }
  return h(
    "section",
    { "aria-label": label, "aria-busy": status === "loading" },
    h("h2", null, label),
    body,
    backButton,
  );
}

// Call at handoff. A receipt describes an observed run, never authorization.
// The release system must independently validate artifact provenance.
type Receipt = {
  step: Step;
  surface: Surface;
  revision: string;
  cases: number;
  success: boolean;
  recovery: boolean;
  denied: boolean;
  backfill: "verified" | "not-needed";
  evidence: string;
};
export function requireCoverage(revision: string, surface: Surface, records: readonly Receipt[]) {
  if (!revision.trim() || !["web", "mobile"].includes(surface)) throw new Error("Unknown target");
  const required = (Object.keys(screens) as Step[]).filter((key) => !screens[key].held);
  if (!required.length) throw new Error("No released scope");
  for (const key of required) {
    const rows = records.filter(
      (row) => row.step === key && row.revision === revision && row.surface === surface,
    );
    const r = rows[0];
    if (
      rows.length !== 1 ||
      !r ||
      !Number.isSafeInteger(r.cases) ||
      r.cases <= 0 ||
      r.success !== true ||
      r.recovery !== true ||
      r.denied !== true ||
      !["verified", "not-needed"].includes(r.backfill) ||
      !r.evidence?.trim()
    )
      throw new Error("Missing or contradictory evidence for " + key);
  }
  return required;
}
