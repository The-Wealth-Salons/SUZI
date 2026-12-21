// Render only sample results that have already passed the extraction validator.
type Block = { id: string; text: string };
type Claim = {
  field: string;
  evidence: readonly { block_id: string; quote: string }[];
};
type UnknownField = { field: string; reason: string };
export type SampleRun = {
  tool: string;
  version: string;
  sampleId: string;
  blocks: readonly Block[];
  claims: readonly Claim[];
  unknown_fields: readonly UnknownField[];
};
export function highlight(
  blocks: readonly Block[],
  blockId: string,
  quote: string,
) {
  const matching = blocks.filter((b) => b.id === blockId);
  const source = matching[0]?.text;
  if (!source || matching.length !== 1 || !quote.trim()) return null;
  const start = source.indexOf(quote);
  if (start < 0 || start !== source.lastIndexOf(quote)) return null;
  return {
    before: source.slice(0, start),
    mark: quote,
    after: source.slice(start + quote.length),
  };
}
export function readingView(run: SampleRun) {
  return run.claims.map((claim) => {
    const segments = claim.evidence.map((e) =>
      highlight(run.blocks, e.block_id, e.quote),
    );
    const verified = segments.length > 0 && segments.every((s) => s !== null);
    return { field: claim.field, verified, segments: verified ? segments : [] };
  });
}
export function checklist(run: SampleRun) {
  const clean = (s: string) => s.replace(/[\r\n\t\u2028\u2029]+/g, " ").trim();
  return run.unknown_fields
    .map((u) => "[ ] " + clean(u.field) + " (" + clean(u.reason) + ")")
    .join("\n");
}
export function exampleCard(
  run: SampleRun,
  limits: readonly string[],
  failures: readonly string[],
) {
  const valid = (x: string) => x.trim().length > 0;
  return {
    tool: run.tool,
    version: run.version,
    sample: run.sampleId,
    limits: limits.filter(valid),
    failures: failures.filter(valid),
    complete:
      [run.tool, run.version, run.sampleId].every(valid) &&
      limits.some(valid) &&
      failures.some(valid),
  };
}
function fields(run: SampleRun) {
  const result = new Map<string, string[]>();
  const add = (key: string, value: string) =>
    result.set(key, [...(result.get(key) ?? []), value]);
  for (const c of run.claims)
    add(
      c.field,
      JSON.stringify(["claim", c.evidence.map((e) => [e.block_id, e.quote])]),
    );
  for (const u of run.unknown_fields)
    add(u.field, JSON.stringify(["unknown", u.reason]));
  return result;
}
export function compareSamples(a: SampleRun, b: SampleRun) {
  if (
    !a.tool.trim() ||
    a.tool !== b.tool ||
    !a.sampleId.trim() ||
    a.sampleId !== b.sampleId ||
    !a.version.trim() ||
    !b.version.trim() ||
    a.version === b.version ||
    !a.blocks.length ||
    a.blocks.length !== b.blocks.length ||
    a.blocks.some(
      (x, i) => x.id !== b.blocks[i]?.id || x.text !== b.blocks[i]?.text,
    )
  )
    return null;
  if ([...readingView(a), ...readingView(b)].some((r) => !r.verified))
    return null;
  const left = fields(a),
    right = fields(b);
  return Array.from(new Set([...left.keys(), ...right.keys()]))
    .sort()
    .map((field) => ({
      field,
      changed:
        JSON.stringify(left.get(field)?.sort()) !==
        JSON.stringify(right.get(field)?.sort()),
    }));
}
