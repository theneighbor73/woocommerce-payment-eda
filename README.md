# Sandbox payment reconciliation

AWS independently checks completed PayPal captures against WooCommerce records. PayPal owns payment facts; the WooCommerce payment plugin owns order/payment status. AWS reads and records agreement or review outcomes; it never captures, refunds or changes orders.

Start with the [V1 architecture and contracts](docs/architecture/v1.md), its [acceptance scenarios](docs/architecture/acceptance.md), and the [runtime decision](docs/architecture/decisions.md). These are review drafts, not an implemented system. V1 supports full completed captures in the sandbox only.

[Repository checks](docs/ci.md) run on draft PRs. No application, infrastructure or deployment is included yet. Milestones do not authorize paid resources or real payments.
