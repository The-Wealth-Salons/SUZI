import { test } from "vitest";
import assert from "node:assert/strict";
import { readingView, highlight, checklist, exampleCard, compareSamples } from "../gtm-adoption";
const claim = (quote: string) => ({
  field: "cost",
  evidence: [{ block_id: "b", quote }],
});
const a = {
  tool: "resource.extract.v1",
  version: "0.1.0",
  sampleId: "01",
  blocks: [
    {
      id: "b",
      text: "Initial consultations are free. Follow-up appointments cost $50.",
    },
  ],
  claims: [claim("Initial consultations are free."), claim("Follow-up appointments cost $50.")],
  unknown_fields: [{ field: "hours", reason: "not_stated" }],
};
const b = { ...a, version: "0.2.0" };
test("qualified cost retains both pieces of evidence", () => {
  const rows = readingView(a);
  assert.equal(rows.length, 2);
  assert.ok(rows.every((r) => r.verified));
  const segment = rows[1]?.segments[0];
  assert.ok(segment);
  assert.ok(a.blocks[0]);
  const { before, mark, after } = segment;
  assert.equal(before + mark + after, a.blocks[0].text);
  assert.equal(mark, "Follow-up appointments cost $50.");
});
test("missing, duplicated or ambiguous evidence stays unavailable", () => {
  for (const blocks of [[], [...a.blocks, ...a.blocks], [{ id: "b", text: "aaa" }]])
    assert.equal(highlight(blocks, "b", "aa"), null);
  assert.equal(readingView({ ...a, claims: [claim("unknown")] })[0]?.verified, false);
});
test("unknown checklist omits the source and prevents injected rows", () => {
  assert.equal(checklist(a), "[ ] hours (not_stated)");
  assert.equal(checklist({ ...a, unknown_fields: [] }), "");
  assert.equal(
    checklist({ ...a, unknown_fields: [{ field: "hours", reason: "a\nb" }] }),
    "[ ] hours (a b)",
  );
});
test("sample cards require explicit limitations and failures", () => {
  assert.equal(exampleCard(a, ["fictional"], []).complete, false);
  assert.equal(exampleCard(a, ["fictional"], ["duplicated quote"]).complete, true);
});
test("same sample highlights changed evidence, ignoring row order", () => {
  assert.deepEqual(
    compareSamples(a, { ...b, claims: [...a.claims].reverse() })?.filter((x) => x.changed),
    [],
  );
  assert.deepEqual(
    compareSamples(a, { ...b, claims: a.claims.slice(1) })?.filter((x) => x.changed),
    [{ field: "cost", changed: true }],
  );
});
test("reject incomparable runs and invalid evidence", () => {
  for (const other of [
    a,
    { ...b, tool: "different" },
    { ...b, sampleId: "02" },
    { ...b, blocks: [{ id: "b", text: "different" }] },
    { ...b, claims: [claim("invented")] },
  ])
    assert.equal(compareSamples(a, other), null);
});

test("evidence ordering within a claim does not change the comparison", () => {
  const evidence = a.claims.flatMap((item) => item.evidence);
  const versionA = { ...a, claims: [{ field: "cost", evidence }] };
  const versionB = { ...b, claims: [{ field: "cost", evidence: [...evidence].reverse() }] };
  const comparison = compareSamples(versionA, versionB);
  assert.ok(comparison);
  assert.equal(comparison.find((item) => item.field === "cost")?.changed, false);
  assert.equal(
    compareSamples(versionA, { ...b, claims: b.claims.slice(0, 1) })?.find(
      (item) => item.field === "cost",
    )?.changed,
    true,
  );
});

import { renderToStaticMarkup as renderPanel } from "react-dom/server";
import { JourneyPanel, requireCoverage } from "../journey-adoption.ts";

const journeyCases = [
  { step: "item1", held: false, names: ["readingView"] },
  { step: "item3", held: false, names: ["highlight"] },
  { step: "item4", held: false, names: ["checklist"] },
  { step: "item5", held: false, names: ["exampleCard"] },
  { step: "item6", held: false, names: ["compareSamples"] },
] as const;
const currentScope = { scope: "sample", revision: "r1", permitted: true };
for (const row of journeyCases) {
  test(
    "journey " + row.step + " binds only its reviewed rules and hides unavailable content",
    () => {
      let called = false;
      const draw = (
        phase: "loading" | "empty" | "error" | "ready",
        revision = "r1",
        permitted = true,
      ) =>
        renderPanel(
          JourneyPanel({
            view: { ...currentScope, step: row.step, phase, surface: "web" },
            current: { ...currentScope, revision, permitted },
            render: (ops) => {
              called = true;
              assert.deepEqual(Object.keys(ops), [...row.names]);
              assert.ok(Object.values(ops).every((x) => x !== undefined));
              return "Visible sample";
            },
            retry: () => {},
            back: () => {},
          }),
        );
      for (const phase of ["loading", "empty", "error"] as const)
        assert.doesNotMatch(draw(phase), /Visible sample/);
      assert.doesNotMatch(draw("ready", "r2"), /Visible sample/);
      assert.doesNotMatch(draw("ready", "r1", false), /Visible sample/);
      assert.equal(called, false);
      assert.equal(draw("ready").includes("Visible sample"), !row.held);
      assert.equal(called, !row.held);
    },
  );
}
test("handoff rejects missing, wrong-platform, stale, zero-test and duplicate proof", () => {
  const rows = journeyCases
    .filter((x) => !x.held)
    .map((x) => ({
      step: x.step,
      surface: "web" as const,
      revision: "r1",
      cases: 1,
      success: true,
      denied: true,
      recovery: true,
      backfill: "verified" as const,
      evidence: "fixture",
    }));
  assert.throws(() => requireCoverage("r1", "web", []));
  if (!rows.length) return;
  assert.deepEqual(
    requireCoverage("r1", "web", rows),
    rows.map((x) => x.step),
  );
  assert.throws(() => requireCoverage("r2", "web", rows));
  assert.throws(() => requireCoverage("r1", "mobile", rows));
  assert.throws(() => requireCoverage("r1", "web", rows.concat(rows)));
  for (const bad of [
    { cases: 0 },
    { recovery: false },
    { denied: false },
    { success: false },
    { evidence: "" },
  ])
    assert.throws(() =>
      requireCoverage(
        "r1",
        "web",
        rows.map((x) => ({ ...x, ...bad })),
      ),
    );
});
