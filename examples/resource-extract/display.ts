/**
 * Terminal-safe rendering for untrusted strings.
 *
 * Extraction results carry model-supplied values and verbatim evidence
 * quotes. Both can contain control characters or line breaks that would
 * rewrite the operator's terminal display or imitate trusted output lines.
 * The reading view escapes them; the result object and its --json form keep
 * the verbatim data untouched.
 */
export function displayText(value: string): string {
  // Matching control characters is the entire point of this pattern.
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u001f\u007f-\u009f]/g, (ch) => {
    switch (ch) {
      case "\n":
        return "\\n";
      case "\r":
        return "\\r";
      case "\t":
        return "\\t";
      default:
        return `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`;
    }
  });
}
