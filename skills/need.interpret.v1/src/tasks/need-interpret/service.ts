function claimValueSupportedByEvidence(
  value: string,
  evidence: SpannedEvidenceReference[],
  blocks: BlockIndex,
): boolean {
  const valueTokens = normalizeForValueSupport(value);
  if (valueTokens.length === 0) return false;

  // Collect all quote tokens (the union across all evidence / quotes).
  const allQuoteTokens = new Set<string>();
  for (const ref of evidence) {
    const blockText = blocks.get(ref.evidence_id)?.get(ref.block_id);
    if (blockText === undefined) continue;
    for (const token of normalizeForValueSupport(ref.quote)) {
      allQuoteTokens.add(token);
    }
  }

  // Classify value tokens into numeric (integer or decimal) and word tokens.
  const numericRE = /^\d+(\.\d+)?$/;
  const valueNumerics = valueTokens.filter((t) => numericRE.test(t));
  const valueWords = valueTokens.filter((t) => !numericRE.test(t));

  // Every numeric token from the value must appear verbatim in a quote.
  // If a numeric value is missing from the evidence, validation fails.
  for (const num of valueNumerics) {
    if (!allQuoteTokens.has(num)) return false;
  }

  // For word tokens, a majority (≥ 50%, rounded up) must match, with a
  // minimum of two matches required whenever the value contains at least
  // two word tokens. This policy prevents unsupported validation of
  // partial matches in ambiguous cases where a single token may deceptively
  // appear valid. For example, the word "Spanish" shared between the
  // value "Spanish undocumented immigrant" and the quote "Spanish" alone
  // does not suffice to substantiate the value.
  // In contrast, "Spanish" and "immigrant" would meet the floor-2 and
  // majority thresholds required to establish support.
  if (valueWords.length > 0) {
    let matches = 0;
    for (const word of valueWords) {
      if (allQuoteTokens.has(word)) matches++;
    }
    const threshold =
      valueWords.length >= 2
        ? Math.max(2, Math.ceil(valueWords.length * 0.5)) // Apply floor-2 policy.
        : 1; // With fewer than two tokens, require exact match.
    if (matches < threshold) return false;
  }

  // If all checks pass, conclude that the value is supported by the evidence.
  return true;
}