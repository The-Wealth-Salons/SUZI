/**
 * Builds a contract-valid resource.extract.v1 input from plain text, so the
 * demo (and a first-time contributor) never has to hand-write the envelope:
 * provenance boilerplate, block splitting and the evidence digest are all
 * mechanical, and getting any of them wrong fails closed as INVALID_INPUT.
 *
 * The text is split into evidence blocks on blank lines. Block text is the
 * trimmed paragraph, exactly — quotes are later checked against these bytes,
 * so this function never normalizes inside a paragraph.
 *
 * The provenance below says what the demo actually is: text a caller pasted
 * or pointed at on their own machine (a community submission, manually
 * entered, unreviewed). It is synthetic bookkeeping for a local run, not a
 * claim about any real-world source.
 */
import { computeEvidenceContentSha256 } from "../../src/tasks/resource-extract/digest.js";
import { RESOURCE_FIELDS } from "../../src/tasks/resource-extract/types.js";
import type {
  EvidenceBlock,
  ResourceExtractionInput,
  ResourceField,
} from "../../src/tasks/resource-extract/types.js";

export const DEMO_EVIDENCE_ID = "ev-demo-1";

export interface BuildInputOptions {
  /** Defaults to every contract field. */
  requestedFields?: readonly ResourceField[];
  /** Optional target label for a `new_candidate` request. */
  nameHint?: string;
  /** Injectable for deterministic tests; defaults to a fresh id. */
  requestId?: string;
  /** Injectable for deterministic tests; defaults to now. */
  retrievedAt?: string;
}

export function splitIntoBlocks(text: string): EvidenceBlock[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter((paragraph) => paragraph.length > 0)
    .map((paragraph, index) => ({ block_id: `b${index + 1}`, text: paragraph }));
}

export function buildInputFromText(
  text: string,
  options: BuildInputOptions = {},
): ResourceExtractionInput {
  const blocks = splitIntoBlocks(text);
  if (blocks.length === 0) {
    throw new Error("no evidence text: the document is empty");
  }
  const requestedFields = options.requestedFields ?? RESOURCE_FIELDS;
  return {
    contract_version: "1.0",
    request_id: options.requestId ?? `demo-${Date.now()}`,
    target: {
      mode: "new_candidate",
      ...(options.nameHint !== undefined ? { name_hint: options.nameHint } : {}),
    },
    requested_fields: [...requestedFields],
    evidence: [
      {
        evidence_id: DEMO_EVIDENCE_ID,
        source_ref: "suzi-demo:caller-supplied-document",
        source_kind: "community_submission",
        retrieved_at: options.retrievedAt ?? new Date().toISOString(),
        language_hint: "en",
        content_sha256: computeEvidenceContentSha256(blocks),
        blocks,
        provenance: {
          record_ref: "suzi-demo:record/1",
          origin_kind: "community_contribution",
          contribution_ref: "suzi-demo:contribution/1",
          collected_by_ref: "suzi-demo:demo-cli",
          collection_method: "manual_entry",
          verification_state: "unreviewed",
          rights_record_ref: "suzi-demo:rights/caller-supplied",
          handling_policy_ref: "suzi-demo:policy/local-demo",
          preparation: [],
        },
      },
    ],
  };
}
