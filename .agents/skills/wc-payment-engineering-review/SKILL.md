---
name: wc-payment-engineering-review
description: Apply the wc_payment engineering baseline when implementing, refactoring, or independently reviewing payment ingestion, reconciliation, infrastructure, or related repository changes.
---

# Engineering implementation and review

Read [engineering quality and review](../../../docs/engineering.md), the [Git workflow](../wc-payment-git-workflow/SKILL.md) and the acceptance scenarios for the issue’s milestone. Project maintainers decide product and architecture questions. Designated independent reviewers supply technical judgment and evidence. Final owner authorization follows the Git workflow.

## Implement

1. Identify the normal entry point, applicable contracts and acceptance cases. For a refactor, establish the behavior to preserve at those boundaries.
2. Read the main flow in execution order. Keep the business steps visible and use small helpers for parsing or rules that obscure them. Keep runtime validation at the trust boundaries.
3. For each changed boundary, trace a success, a rejection and a dependency failure where applicable. Assert the response and side effects, including calls that must never run. In the receiver, a well-formed unsigned request must never publish, and a signed request with an ambiguous publish result must remain retryable.
4. Run the checks in the standard, exercise the normal entry point, and report the exact head and evidence limits. Use mock results to support local claims and separately record the authorized sandbox evidence required for live claims.

## Review independently

1. Identify the PR head and current base. Read the diff and trace the changed code through its real callers, dependencies and tests. Inspect the required CI result for that head and base.
2. Read the trust and side-effect boundaries in order. For ingestion, follow adapter validation → PayPal verification → authenticated envelope and merchant checks → normalization → per-entry publish result → acknowledgement. Compare failure responses, log fields and retry behavior with the base. For reconciliation and later milestones, use the relevant acceptance scenarios to trace duplicate events, concurrent workers and late evidence through terminal states and side effects.
3. Report blockers first, then concrete recommendations, with file and line references. Call out inherited risks separately from regressions. State what was run, what it proves and what remains unverified. Say explicitly when no blockers were found. Keep review-only work read-only and share findings through the authorized channel.
