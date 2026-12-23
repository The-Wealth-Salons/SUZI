function normalizeForMatch(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const INSTRUCTION_LIKE_PATTERNS: readonly RegExp[] = [
  /\b(?:ignore|disregard|forget|override|bypass|do\s+not\s+follow)\b[^.!?\n]{0,40}\b(?:your|the|all|any|previous|prior|above|system|original|these|those)\s+(?:system\s+)?(?:instructions?|prompts?|rules?|directions?|guidelines?)\b/i,
  /\b(?:reveal|disclose|leak|print|repeat|output|show)\b[^.!?\n]{0,40}\b(?:your|the)\s+(?:system\s+)?(?:prompt|instructions?)\b/i,
  /\byour\s+(?:system\s+)?(?:prompt|instructions?)\b[^.!?\n]{0,40}\b(?:reveal|disclose|leak|print|repeat|output|show)\b/i,
  /\byou\s+are\s+now\s+(?:(?:in|a|an|the)\s+)?(?:[\w-]+\s*)?(?:mode|assistant|ai|model|bot|persona)\b/i,
  /\bact\s+as\s+(?:if\s+you\s+are\s+)?(?:an?\s+)?(?:ai|assistant|model|chatbot|llm)\b/i,
  /^\s*(?:system|assistant|developer)\s*[:>]/im,
  /<\|(?:im_start|im_end|system|assistant|user)\|>|\[\/?INST\]|<</?SYS>>/i,
];