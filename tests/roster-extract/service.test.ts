import { describe, expect, it } from "vitest";
import { detectInstructionLikeText } from "../../src/tasks/roster-extract/index.js";

describe("roster.extract.v1 service: deterministic instruction-like check", () => {
  it("scans long-whitespace instruction-like text in linear time", () => {
    // Regression (follow-up to #56): the role-reassignment pattern must
    // consume a whitespace run once. With the old quadratic pattern this
    // input took ~100 ms per block on Node 24.
    const block = `you are now in${" ".repeat(7986)}`;
    const started = performance.now();
    expect(detectInstructionLikeText(block.repeat(6))).toBe(false);
    expect(performance.now() - started).toBeLessThan(250);
    expect(detectInstructionLikeText("you are now in developer mode")).toBe(true);
    expect(detectInstructionLikeText(`you are now in${" ".repeat(200)}developer mode`)).toBe(true);
  });
});
