# Minimal decision record

Status: owner-approved V1 requirements; implementation, deployment and integration evidence remain unverified. TypeScript/Node.js is owner-selected for V1; no deployment tool is chosen.

## ADR 001: a read-only referee

PayPal supplies capture facts, WooCommerce's plugin manages the order, and AWS records whether they agree. This avoids two systems competing to change order state. A mismatch creates review work rather than an automatic correction. Owner-selected V1 event scope is PENDING, DECLINED and COMPLETED capture webhooks in sandbox. PENDING is a nonterminal observation. DECLINED is terminal capture-specific reconciliation only when definitive provider evidence and exact Woo attempt evidence agree; it never declares the order unpaid. Paid RECONCILED remains exclusive to one full COMPLETED capture per order; authorizations, refunds, reversals, partial/multiple successful captures and fulfillment remain outside scope.

## ADR 002: at-least-once transport, durable conditional state

Owner decision: use **one DynamoDB ledger table per deployed environment** for V1, with distinct scoped namespaces/item types for events, captures, order-success guards and later notification/review records as needed. These are not separate event/capture/order tables, and the guard is not a full order projection. This is an access-pattern choice, not a DynamoDB transaction requirement. Validate precise schema/index needs in milestone 3; conditional claims, atomic transitions and immutable evidence remain unchanged.

Use EventBridge → SQS buffering and DynamoDB conditional business claims. Event ID deduplicates delivery; scoped capture ID identifies the reconciliation operation. Independent queue/DLQ boundaries and lease recovery are required; neither FIFO transport nor a strongly consistent read would remove the need for conditional transitions. A capture claim alone cannot enforce the one-full-capture-per-order rule. Commit the first order-to-capture success guard and owned capture success atomically. A distinct COMPLETED capture seeking success for that order requires review, preserving the original observation and allowing no second confirmation intent. The order guard is scoped to environment, merchant and store; a version change cannot reset it. Lifecycle changes for one capture use conditional revisions and preserve event history; an earlier PENDING or uncommitted DECLINED observation must not permanently suppress a later legitimate COMPLETED. Same-capture evidence contradicting terminal declined/paid results requires separate review, not automatic reopening. Distinct pending/declined attempts do not reserve order success. A verified matching decline closes RECONCILED_DECLINED once with its own timestamp; immutable event evidence and terminal capture results are retained. Conflicting known facts or contradictory lifecycle evidence require review/current provider lookup; arrival order alone is insufficient. Identical duplicates do not change result timestamps. Later notification intents follow committed paid or declined consistency with distinct identities: order+paid-kind versus capture+declined-kind. Late decline notices must suppress when already paid or use qualified attempt-specific semantics; sandbox recipients only.

## ADR 003: choose TypeScript/Node.js for V1

| Criterion | TypeScript on Node.js | Go |
| --- | --- | --- |
| Delivery/learning | Fits a team comfortable with JS/TS; typed contracts still need runtime JSON validation | Fits a team comfortable with Go; explicit types/errors still need boundary validation |
| Lambda packaging | Compile/bundle TypeScript into JavaScript for a supported Node runtime; control dependencies | Build a native binary for Lambda's OS-only runtime; choose architecture/toolchain explicitly |
| Performance hypothesis | Initialization depends on bundle, imports and SDK clients | A small binary may offer favorable startup/memory; not a measured result for this workload |
| Operational cost | Depends on memory setting, duration, concurrency, logging and remote calls | Same factors; language alone does not establish lower total cost |
| Maintenance | Runtime lifecycle plus dependency updates | Toolchain, binary builds and OS-only runtime lifecycle |

Verified packaging options: [Node Lambda runtime](https://docs.aws.amazon.com/lambda/latest/dg/lambda-nodejs.html), [TypeScript compilation](https://docs.aws.amazon.com/lambda/latest/dg/lambda-typescript.html), [Go Lambda deployment model](https://docs.aws.amazon.com/lambda/latest/dg/lambda-golang.html). Pin supported versions when implementation starts, not from an old runtime example.

Owner decision: use TypeScript/Node.js for V1 because Alex is familiar with TypeScript and the expected workflow spends substantial time waiting for PayPal/Woo/AWS I/O. This reduces learning and review overhead without asserting equal language performance. Use runtime boundary validation; TypeScript types alone do not validate webhook JSON. Go remains a measured alternative if latency, memory or throughput warrants it. No workload benchmarks exist yet.

If performance influences the choice, later benchmark equivalent validation and HTTP behavior at equal architecture/memory, with the same fixtures, connection reuse, concurrency and dependency delays. Compare cold/warm p50/p95, memory and billed duration, separating remote latency from handler CPU. Cloud benchmarking requires separate authorization. Do not build two full implementations just to choose a runtime. AWS SAM/monorepo layout is an option for a later infrastructure decision, not an accepted requirement.

## Review decisions and integration gates

| Decision / unknown | Recommended next step | Gate |
| --- | --- | --- |
| Runtime (decided) | TypeScript/Node.js for V1; pin a supported runtime and dependencies when coding | Milestone 2 setup |
| Plugin and capture/order/attempt mapping | Pin plugin/version; prove full paid-capture linkage and exact declined-attempt evidence; generic order failed is insufficient. If the plugin cannot expose a failed attempt, decline reconciliation must remain review pending an owner-approved evidence source | Before milestone 3 terminal outcomes; ingestion fixtures may proceed independently |
| Event scope (decided) | Capture PENDING/DECLINED/COMPLETED only; PENDING nonterminal, verified matching DECLINED terminal per capture, COMPLETED paid terminal with one success/order; multiple unsuccessful attempts allowed | Contracts and fixtures |
| Event naming/representation | Milestone 2 acceptance requires genuine signed COMPLETED and DECLINED evidence plus synthetic authenticated sparse PENDING coverage. Keep PENDING INCOMPLETE until a genuine configured-app PENDING representation supports a READY decision; never infer terminal state from it | Milestone 2 acceptance; before enabling PENDING READY |
| Currency (decided) | Sandbox USD only, exponent 2; exact decimal/minor-unit handling | Test in milestone 2 |
| Woo paid-state (decided) | `processing` or `completed`, non-null paid timestamp, exact capture linkage/configured PayPal gateway, matching full gross amount/currency; verify installed plugin including virtual goods | Integration evidence before milestone 3 paid outcome |
| Declined notice policy (decided) | Only committed verified decline; attempt-specific wording, suppress when already paid, defer/review unknown evidence; sandbox recipient, no blind retry or aggregate failure claim; final check can race with a new payment | Test in milestone 5 |
| Retry/retention | Validate proposed limits against actual API latency, queue redrive and operator replay horizon | Before reliability acceptance/provisioning |

No sandbox API calls, installed-plugin inspection, AWS deployment, IAM validation or runtime benchmark was performed for this documentation task. The private design canvas was not accessed; the specification uses the owner-provided V1 architecture summary. External API documentation verifies capabilities, not the behavior of an installed plugin or account configuration.

## ADR 004: local ingestion implementation (issue #5)

Use AWS SAM, HTTP API payload v2 and esbuild on Node.js 24 for the first slice. This keeps TypeScript packaging and the approved AWS resources in one template. Local integration uses HTTP mock verification and a narrow template-pattern bus/queue harness. The deployed representation gate remains closed pending per-event signed sandbox evidence. Infrastructure and live IAM/delivery acceptance remain unverified; see [ingestion setup](../ingestion.md).
