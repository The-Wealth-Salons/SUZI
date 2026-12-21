# match.explain.v1 prompt package changelog

## 1.0.0

- Initial pinned package. Explanation of caller-supplied, caller-ranked
  matches with evidence-quoted statements, order preservation as a hard
  rule, unknowns stated with reasons instead of guesses, governance-aware
  caller contract (provider / subject / viewer roles kept distinct
  service-side; governance values never reach the model), and fail-closed
  abstention. Written for small open-weight models first (qwen2.5:7b):
  small numbered steps, an explicit output skeleton, one fact per
  statement.
