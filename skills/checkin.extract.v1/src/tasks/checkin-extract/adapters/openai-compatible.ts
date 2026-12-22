import { SomeType } from "./types";

function isSchemaObject(node: unknown) {
  return node !== null && typeof node === "object" && !Array.isArray(node);
}

function inferType(node: Record<string, unknown>): string | string[] | undefined {
  if ("const" in node) {
    const c = node["const"];
    if (c === null) return "null";
    return typeof c;
  } else if ("enum" in node) {
    const enums: unknown[] = node["enum"] as unknown[];
    const types = new Set(enums.map((v) => (v === null ? "null" : typeof v)));
    const ordered = Array.from(types).sort((a, b) =>
      a === "null" ? 1 : b === "null" ? -1 : 0
    );

    return ordered.length === 1 ? ordered[0] : ordered;
  }
  return undefined;
}

function makeStrictSchemaCopy(node: unknown): unknown {
  if (!isSchemaObject(node)) return node;

  const copy: Record<string, unknown> = { ...node };
  if (!("type" in node)) {
    const inferredType = inferType(copy);
    if (inferredType !== undefined) {
      copy["type"] = inferredType;
    }
  }
  return copy;
}

export function createOpenAICompatibleAdapter() {
  return ({ body }: { body: string }) => {
    const parsed: SomeType = parse(body);

    if (parsed.finishReason === "stop") {
      const canonicalSchema = getCanonicalSchema(parsed);

      try {
        const strictOutput = JSON.parse(parsed.outputText);
        const normalized = normalizeSchema(strictOutput, canonicalSchema);
        parsed.outputText = JSON.stringify(normalized);
      } catch {
        // Handle malformed JSON outputs without throwing unhandled errors
        return {
          error: "INVALID_JSON",
          message: "Malformed model content",
        };
      }
    }

    return parsed;
  };
}