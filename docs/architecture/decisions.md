# Minimal decision record

Status: proposed V1 contracts; existing owner boundaries retained. TypeScript/Node.js is owner-selected for V1; no deployment tool is chosen.

## ADR 001: a read-only referee

PayPal supplies capture facts, WooCommerce's plugin manages the order, and AWS records whether they agree. This avoids two systems competing to change order state. A mismatch creates review work rather than an automatic correction. V1 accepts only sandbox full completed captures, keeping refunds, partials and fulfillment outside the implementation.

## ADR 002: at-least-once transport, durable conditional state

Use EventBridge → SQS buffering and DynamoDB conditional business claims. Event ID deduplicates delivery; scoped capture ID identifies the reconciliation operation. Independent queue/DLQ boundaries and lease recovery are required; neither FIFO transport nor a strongly consistent read would remove the need for conditional transitions. A capture claim alone cannot enforce the one-full-capture-per-order rule. Commit the first order-to-capture success guard and owned capture success atomically. A distinct capture for that order requires review, preserving the original observation and allowing no second confirmation intent. The order guard is scoped to environment, merchant and store; a version change cannot reset it. Terminal duplicates do not change result timestamps. Notification work later follows committed success and has separate identity/state.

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
| Plugin and capture/order mapping | Pin plugin/version; demonstrate exact read-only linkage with synthetic/sandbox evidence; no guessing `transaction_id` semantics | Before milestone 3 success path; ingestion fixtures may proceed independently |
| Merchant, currency and scope | One sandbox merchant, USD only, one full capture/order initially | Confirm before milestone 2 live sandbox validation |
| Woo paid-state policy | `processing` or `completed` plus paid timestamp, matching configured gateway; verify virtual-goods behavior | Before milestone 3 success path |
| Retry/retention | Validate proposed limits against actual API latency, queue redrive and operator replay horizon | Before reliability acceptance/provisioning |

No sandbox API calls, installed-plugin inspection, AWS deployment, IAM validation or runtime benchmark was performed for this documentation task. The private design canvas was not accessed; the specification uses the owner-provided V1 architecture summary. External API documentation verifies capabilities, not the behavior of an installed plugin or account configuration.
