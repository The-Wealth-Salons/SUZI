import { createHash } from "node:crypto";
import type { EvidenceBlock } from "./types.js";

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * The single definition of evidence content_sha256.
 *
 * Serialization: UTF-8 bytes of JSON.stringify of the ordered array
 * [[block_id, text], ...] for the source's blocks, exactly as supplied.
 * Block order is significant. No Unicode normalization is applied, so the
 * digest covers the exact text the model sees and quotes are checked against.
 */
export function computeEvidenceContentSha256(
  blocks: readonly EvidenceBlock[],
): string {
  const canonical = JSON.stringify(blocks.map((b) => [b.block_id, b.text]));
  return sha256Hex(Buffer.from(canonical, "utf8"));
}

/**
 * Deterministic JSON with lexicographically sorted object keys, used for
 * receipt digests (input and schema digests). Not used for evidence digests.
 *
 * Objects are serialized with keys in lexicographic order.  Arrays stay in
 * their supplied order.  JSON.stringify emits array-index keys (strings that
 * are canonical base-10 integers ≥ 0) in numeric order regardless of insertion
 * order, even on null-prototype objects.  To prevent that, we build the JSON
 * text ourselves so object keys honour the documented sort.
 */
export function canonicalJson(value: unknown): string {
  return serializeSorted(value);
}

function serializeSorted(value: unknown): string {
  if (Array.isArray(value)) {
    const parts = (value as unknown[]).map(serializeSorted);
    return `[${parts.join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).sort(
      ([a], [b]) => (a < b ? -1 : a > b ? 1 : 0),
    );
    const parts = entries.map(
      ([k, v]) => `${JSON.stringify(k)}:${serializeSorted(v)}`,
    );
    return `{${parts.join(",")}}`;
  }
  return JSON.stringify(value);
}
