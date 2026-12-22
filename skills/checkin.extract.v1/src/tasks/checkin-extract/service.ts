import type { CheckinExtractionResult } from "../../../types.js";
import {
  TaskFailure,
  detectInstructionLikeText,
  fail,
  governanceRolesDistinct,
  inputCrossChecksPass,
  indexBlocks,
  isAdapterResponse,
  run,
  snapshotValidatedInput,
  targetLabelMatchesEvidence,
  validateInput,
  validateOutput,
} from "../../../shared.js";

interface CheckinExtractionService {
  execute(input: unknown): Promise<CheckinExtractionResult>;
}

function createService(adapter) {
  const strictContract = {};
}

function validateValues(input,adapter)