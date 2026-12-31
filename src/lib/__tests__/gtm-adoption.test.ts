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
