# Acceptance scenarios and milestone handoff

These are requirements for later executable tests, **not tests that already pass**. Use fictional fixtures and mocked dependencies first; app-associated sandbox events only after environment authorization. Keep assertions and redacted summaries, not raw payment/customer responses. Existing CI checks repository configuration and prospective merge validity, not payment behavior. TypeScript/Node.js, USD-only sandbox (exponent 2), Woo paid-state and declined-notice requirements are owner-approved. Retry/retention and physical schema/index details remain for later tests/review; exact plugin mapping remains unverified.

## Milestone 2: three-event ingestion

| Scenario | Required assertion |
| --- | --- |
| Authentic COMPLETED and DECLINED; synthetic sparse PENDING | Verify genuine COMPLETED and DECLINED with the configured webhook ID and original event; require SUCCESS and 200 only after successful bus entry. Verify sparse PENDING through the authenticated synthetic harness and route it as INCOMPLETE |
| Genuine PENDING representation gate | A genuine app-associated PENDING event from the configured app remains required before PENDING may become READY; live PENDING evidence is not claimed. PENDING is passive and nonterminal, with no polling, notice or order mutation |
| DECLINED versus DENIED/version | Verify official v2 catalog, app subscription and actual signed sandbox payloads; DENIED is not an alias; unknown representation is durably INCOMPLETE, never interpreted as completed v2 |
| Bad JSON, missing verification header, oversize body or invalid stable event ID | Deterministic 4xx; no bus side effect where envelope cannot be processed safely |
| Signature FAILURE, 200 missing verification status, wrong supplied merchant | Reject, metric and no body/header/token logging |
| Verification API timeout/5xx | 503; no bus call; bounded timeout |
| Out-of-scope authorization/refund/reversal or other type | 204 with reason counter; no supported capture lifecycle overwrite |
| Pending/declined lack linkage/amount/final-capture facts | Preserve unknowns as null; event-specific completeness gate, no completed-field assumptions or invented order match |
| Supported event missing capture ID, missing completed facts or contradictory resource status | Durable INCOMPLETE disposition after bus handoff; event-only record when no capture ID; no order guard, terminal reconciliation or notice |
| Decimal money fixtures | Approved USD-only `12.50`/`12.5` → `1250`; reject other currencies and malformed/excess precision; missing amount stays unknown, never zero |
| PutEvents 200 with entry error, missing entry or missing EventId | Receiver does not return 2xx; retry remains possible |
| Publish succeeds, response lost | Duplicate publication remains safe with stable provider event/capture identities |
| Invalid bus/rule/target permissions | Later authorized test proves queue receipt or diagnoses the boundary; receiver 200 alone cannot pass |
| Three selected event types reach queue | Source/type/schema rules route each normalized shape; no sensitive evidence published |

Pin event-specific adapters only after sandbox evidence. The fixture examples are our internal representation, not verified examples of every provider payload. Ingestion fixture work can proceed while plugin linkage/failed-attempt mapping remains open; terminal reconciliation cannot be claimed until its evidence gate is proven. No cloud resources are authorized by this spec.

## Milestones 3–4: lifecycle, terminal outcomes and recovery

| Scenario | Required assertion |
| --- | --- |
| PENDING → COMPLETED, same capture | Preserve original event; conditional revision advances from OBSERVED; exact Woo paid comparison and atomic order guard produce RECONCILED once |
| PENDING → DECLINED, same capture | Definitive decline plus exact Woo attempt agreement closes RECONCILED_DECLINED once with fixed declineReconciledAt and decline intent; no order-success guard |
| PENDING alone | Nonterminal observation, acknowledge once recorded; no infinite polling, invented completion, order failure or notice |
| Definitive DECLINED with matching Woo attempt | Capture-specific terminal consistency, not discrepancy; no paid confirmation or order status write |
| Missing Woo failed-attempt record / capture ID / merchant / amount evidence | Bounded lag/enrichment attempt only with proven mapping; precise event/capture review reason if unresolved; generic Woo failed/unpaid status never suffices |
| Declined capture A, completed capture B, same Woo order | A may close declined; B may close paid and claim success guard; no aggregate failed/unpaid state from A |
| Inverted delivery: B paid first, A declined later | Preserve B, guard and paid timestamp; A can reconcile its verified declined attempt but its notice is suppressed when order already paid |
| Multiple pending/declined captures, one order | Each attempt retains independent history; none reserves order-success guard or blocks a distinct paid capture |
| Identical duplicate terminal decline | Reuse outcome/intent/disposition; no decline timestamp mutation or second declined notice |
| Late PENDING/DECLINED after paid RECONCILED | No success regression or second notice; current capture GET distinguishes stale evidence from a separate contradiction/review |
| Late PENDING after terminal decline / COMPLETED after terminal decline for same capture | Verify ambiguous current state; preserve terminal decline/timestamp, separate review on genuine contradiction; no blind overwrite or automatic paid intent |
| DECLINED versus COMPLETED contradictory evidence before terminal result | Current authenticated capture GET plus immutable-fact checks resolves where possible; only authentic complete evidence and Woo agreement can close a terminal outcome; otherwise review |
| Same event ID changes content or known immutable facts conflict | Preserve original evidence; separate conflict/review, never last-arrival-wins |
| Apparent ordering reversal / same timestamps | Arrival/create/update times are not total order; use provider lookup when ambiguous, no heuristic overwrite |
| Provider GET timeout/404/permission fault or unsupported status | Bounded transient retry or configuration alert/review, no inferred decline/completion; never invoke capture/refund/authorization APIs |
| Completed paid-state rule | Require processing/completed plus non-null paid timestamp, exact capture linkage/configured PayPal gateway and matching full gross amount/currency; validate installed plugin including virtual goods before claiming integration success |
| Completed capture with wrong identity/amount/currency/gateway, absent paid evidence or non-full shape | No paid intent, correction or success guard; bounded lag retry where appropriate, otherwise review |
| Completed event sees Woo Pending then paid / temporary metadata lag | Bounded persisted retries converge; exhaustion produces review, not permanent suppression from a prior observation |
| Woo 401/403, 429/5xx/timeout | Configuration versus transient failures distinguished; bounded retry/redrive, no false business agreement |
| Two workers race same capture but different lifecycle events | Conditional event/capture revision/owner guards preserve both observations; stale owner cannot overwrite the resolved or terminal result |
| Distinct COMPLETED captures race for same Woo order | Force comparisons to pass against respective plugin snapshots, race final transactions: one guard and paid RECONCILED, loser review; only winner creates paid intent |
| Distinct COMPLETED capture arrives after paid success | Even if plugin now matches B, B goes to review; original guard/result/timestamps unchanged; no second paid intent |
| Crash/timeout during order-guard success transaction | All required guard/result/intent writes commit or none; consistent transactional recovery reuses same-capture success, rejects distinct-capture overwrite |
| Crash during decline terminal commit / queue acknowledgment lost | Decline result/intent/disposition atomic; replay cannot mutate decline timestamp or duplicate intent |
| Crash after claim, takeover, stale owner resumes | Lease recovery works; owner/revision conditions reject stale commit |
| Missing event, unknown internal schema, failed bus target versus worker | No invented outcome; separate delivery and worker DLQs, observable schema failure and repair/replay through same keys |
| Early retry, future partial batch failure, retention/replay boundary | No API hammering/lost record; preserve budgets/identities, test replay policy before deleting dedupe keys |

Use deterministic clocks/HTTP fakes for lifecycle and retry cases. Local or separately authorized sandbox DynamoDB tests must demonstrate conditional contention, atomic order guard, decline commit and lost-response recovery; mocks alone do not prove atomicity. Assert no order-update/capture/refund client path. Runtime boundary validation is required even with TypeScript types.

## Milestone 5: two notification kinds

Committed paid RECONCILED plus order guard produces order+paid-kind intent. Committed RECONCILED_DECLINED produces capture+declined-kind intent; PENDING, incomplete, unresolved and review outcomes produce neither. Replay each stream/queue path: dedupe with the correct key and preserve terminal timestamps.

Test decline A then paid B and B-before-A delivery. Before decline send, read success guard/current Woo paid evidence: already paid suppresses the decline notice, unavailable evidence defers/reviews it. A payment racing after the final read cannot be atomically fenced against email; notice wording must describe only the declined attempt, never declare the whole order unpaid/cancelled or request another payment solely on that evidence. This is the approved notice policy: defer/review unverifiable evidence, no blind send retry or aggregate failure claim; keep the external-send race limitation explicit.

Crash the relay before/after queue acceptance; recover durable intent. For both notification kinds, crash before send, after uncertain provider acceptance, and after SENT commit: retry safely, flag SEND_UNKNOWN for review, or reuse SENT. No exactly-once or inbox-delivery claim. Only the configured sandbox test recipient may receive these notices; no actual buyer addresses.

## Milestone 1 review checklist

- [V1](v1.md) distinguishes provider lifecycle from AWS states and attempt outcomes from order-level paid success.
- Event-specific examples, signature mapping and verified-versus-unverified payload gates support ingestion fixtures without guessing plugin behavior.
- Immutable evidence, conditional lifecycle updates, two terminal outcomes and one paid capture/order are consistent across the contract and ADR.
- [Decisions](decisions.md) retains TypeScript/Node.js and approved currency/paid-state/notice requirements separately from unverified plugin mapping and retry/retention/schema gates.
- Primary-source links support capabilities, not untested account/plugin behavior; no private canvas URLs, local paths, secrets or real payment/customer data appear.

## Issue #5 local evidence boundary

Run `npm run check`, `npm test`, `npm run build`, `npm run validate:infra` and `npm run demo`. Local tests cover three exact synthetic events, signature rejection/dependency failures, envelope/merchant validation, nullable incomplete facts, USD parsing, malformed PutEvents results and transport ambiguity, repeated publication and template routing exclusions. The HTTP verifier uses a loopback mock; queue receipts use an in-memory harness. SAM lint checks the template separately. None is real PayPal, EventBridge, SQS, CloudWatch or installed-plugin evidence. Actual signed event representations, event availability, deployed queue/DLQ delivery and plugin linkage remain follow-up acceptance gates. [Commands and deployment plan](../ingestion.md).
