import { readFileSync, writeFileSync } from "fs";
import { createMockAdapter, createSkillService } from "./services";

function buildAdapter(kind: string | undefined): any {
  if (kind === "mock") {
    console.warn(
      "WARNING: MOCK MODE, NO MODEL. The adapter returns a canned response written for the bundled sample evidence. " +
        "This demonstrates the offline workflow and real validation; it is not inference and says nothing about model accuracy.\n"
    );

    let canned: string;
    try {
      canned = readFileSync("path/to/mock/output.json", "utf8");
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code ?? "unknown";
      throw new Error(`cannot read canned model output (${code === "ENOENT" ? "file not found" : code})`);
    }

    return createMockAdapter({ cannedOutputText: canned });
  } else if (kind === "live") {
    return createSkillService({ liveOption: true });
  } else {
    throw new Error("Unsupported adapter kind.");
  }
}

async function main(): Promise<number> {
  const service = buildAdapter("mock");
  const input = readFileSync("input.json", "utf8");
  const result = await service.execute(input);
  const text = `${JSON.stringify(result, null, 2)}\n`;

  try {
    writeFileSync("output.json", text, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? "unknown";
    throw new Error(`cannot write output file (${code === "ENOENT" ? "file not found" : code})`);
  }

  return 0;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});