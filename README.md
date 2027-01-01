# Sandbox payment reconciliation

AWS records PayPal PENDING observations and independently reconciles definitive DECLINED attempts and full COMPLETED captures against WooCommerce evidence. PayPal owns payment facts; the WooCommerce payment plugin owns order/payment status. AWS reads and records agreement or review outcomes; it never captures, refunds or changes orders.

Start with the [V1 architecture and contracts](docs/architecture/v1.md), its [acceptance scenarios](docs/architecture/acceptance.md), and the [runtime decision](docs/architecture/decisions.md). These documents are the approved V1 specification and owner-approved requirements; implementation, deployment and integration evidence remain unverified. V1 handles only `PAYMENT.CAPTURE.PENDING`, `PAYMENT.CAPTURE.DECLINED` and `PAYMENT.CAPTURE.COMPLETED` in the sandbox. Matching COMPLETED means paid reconciliation; a verified matching DECLINED attempt has its own terminal reconciliation outcome. Neither pending nor declined attempts mark an order unpaid or block a later successful attempt.

[Repository checks](docs/ci.md) run on draft PRs. No application, infrastructure or deployment is included yet. Milestones do not authorize paid resources or real payments.

Use the [engineering standard](docs/engineering.md) for implementation and code review.

Local milestone 2 entry point: [run the webhook ingestion demo](docs/ingestion.md). Uses fictional fixtures and mocks; no deployment required.
