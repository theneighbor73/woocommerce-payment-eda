# Acceptance scenarios and milestone handoff

These are requirements for later executable tests, **not tests that already pass**. Use fictional fixtures and mocked dependencies first; app-associated sandbox events only after separate environment authorization. Preserve assertions and redacted summaries, not raw provider/customer responses. Existing CI checks repository configuration and prospective merge validity; it does not test payment behavior.

## Milestone 2: ingestion can start with these contracts

| Scenario | Required assertion |
| --- | --- |
| Valid completed capture | Exact verification request contains configured webhook ID and original event; SUCCESS maps to normalized v1 detail; 200 only after successful bus entry |
| Bad JSON, missing header, oversize body | Deterministic 4xx; no verification/bus side effect where input cannot be processed safely |
| Signature FAILURE, HTTP 200 with missing verification status, wrong merchant | No event accepted; failure metric; no body/header/token logging |
| Verification API timeout/5xx | 503; no bus call; bounded dependency timeout |
| Unknown authenticated type/version | 204 with reason counter; no normal reconciliation; no lifecycle overwrite |
| Supported event missing ID/linkage/amount or contradictory status | 422 and observable rejection, no bus entry |
| Money validation | USD `12.50` and `12.5` → `1250`; reject excess precision, nonpositive, exponent notation, unsupported currency |
| PutEvents HTTP 200 with entry error, missing response entry or missing EventId | Receiver does not return 2xx; retry remains possible |
| Publish succeeds but response is lost | Retry can publish again; stable event/capture facts survive, without assuming exactly-once delivery |
| Invalid bus/rule/target permissions | Later authorized integration test detects absent queue receipt; alarms/DLQ show boundary; receiver 200 alone never passes |
| Valid sandbox capture traverses bus to queue | Same synthetic/sandbox capture and schema observed at queue; no sensitive evidence published |

Before coding: use the chosen TypeScript/Node.js runtime and confirm sandbox scope. Can build fixture-driven receiver tests while plugin linkage remains open; cannot claim a working reconciliation until that gate is proven. No AWS resources are authorized by this spec.

## Milestones 3–4: reconciliation and reliability

| Scenario | Required assertion |
| --- | --- |
| Exact linkage, total/currency/gateway and paid status | One RECONCILED observation and one fixed reconciliation timestamp; no Woo write |
| Wrong capture/order identity, total/currency or gateway | REVIEW_REQUIRED with precise redacted reason; no correction or notification |
| Woo Pending then Processing / temporarily missing metadata | Bounded retries converge; attempt budget persists across invocations |
| Pending past consistency deadline | Durable REVIEW_REQUIRED, not infinite retries |
| Woo 401/403, timeout/429/5xx | Configuration versus transient errors distinguished; bounded retry/redrive, no false paid mismatch |
| Two workers race the same capture | Barrier forces both to compete; only one conditional claim wins; loser defers or reuses terminal outcome |
| Distinct captures race for the same scoped Woo order | Force both comparisons to pass against their respective observed plugin records, then race final transactions: exactly one guard and RECONCILED result; loser REVIEW_REQUIRED; only the winner creates notification intent |
| Distinct capture arrives after an order already reconciled | Change the synthetic plugin record to match capture B after A succeeded: B goes to review even though comparisons now pass; A, guard, first observation and timestamps remain unchanged; no second confirmation intent |
| Crash/timeout during order-guard success transaction | Either no guard/result/intent commits or all required writes commit; recovery reads guard and capture together; same-capture replay reuses success, distinct-capture conflict cannot overwrite it |
| Different event IDs, same business capture | One business transition; same terminal timestamp; delivery dispositions remain traceable |
| Same event ID/capture with changed immutable facts | Review/security signal; original trusted facts preserved |
| Crash after claim / stale owner wakes after takeover | Lease recovery succeeds; stale owner cannot commit or alter timestamps |
| Crash after commit before queue acknowledgment | Replay leaves state/timestamps unchanged; no new success transition |
| Unsupported/late lifecycle, refunded current order | No regression to paid; late completed event against contradictory current state needs review |
| Event never arrives / queue receives unknown schema | No invented completion; unknown schema fails visibly into processing recovery path |
| Bus target fails versus worker fails | Separate target DLQ and worker DLQ exercised; each can be repaired/replayed using unchanged identities |
| Retry arrives before next-attempt time / batch partially fails | No API hammering or lost record; future batching only retries failed records |
| Replay after retention boundary | Policy demonstrated before deleting dedupe keys; replay must not recreate a completed effect |

Use deterministic clock/HTTP fakes for retry budgets and state guards. Use a local or authorized sandbox DynamoDB integration for atomic contention tests; mocks alone cannot demonstrate database atomicity. Include atomic order-guard/capture-result contention, rollback and lost-response recovery, not just same-capture claims. Assert adapter calls include no order update/capture/refund path. Fault injection must include lost responses, not only explicit error returns.

## Milestone 5: notification safety

Only a committed RECONCILED transition made atomically with its order success guard creates eligible intent; Pending, review and duplicate transitions do not. Replay the stream and notification queue and assert one durable order+kind operation. Crash the relay before/after queue acceptance; recover from durable intent. Crash the notifier before submission, after uncertain submission and after SENT commit: respectively retry safely, mark SEND_UNKNOWN for review, or reuse SENT. Never equate SES acceptance with delivery or claim exactly-once submission. Test with a configured sandbox recipient, no real customer addresses.

## Milestone 1 review checklist

- Owners can identify every source of truth, write prohibition, supported event, state transition and retry/DLQ boundary in [V1](v1.md).
- The normalized example and verification mapping are sufficient to write ingestion fixtures without guessing raw API fields.
- Unverified plugin linkage and remaining owner choices are explicit gates in [decisions](decisions.md), not hidden implementation assumptions.
- Primary documentation links support external capabilities; account/plugin behavior still requires sandbox evidence.
- Documentation contains no private canvas URLs, local paths, credentials or real payment/customer data.
