# Local webhook ingestion slice

Issue #5, milestone 2. Templates only; no resources deployed or transactions performed.

## Run the synthetic demo

Use Node.js 24 and npm. From the task checkout:

```sh
npm ci
npm run check
npm test
npm run validate:infra
npm run build
npm run demo
```

`npm run demo` sends three fictional API Gateway v2 POST events through the receiver. The real HTTP verification client talks only to a temporary loopback mock OAuth/verification server. An in-memory mock bus checks the template's exact array-valued routing pattern and records mock queue receipts. It then injects a bus failure and invalid signature. Expected: three 200 responses, three INCOMPLETE mock queue observations, then 503 and 401. The demo shuts its listener down automatically. No credentials or cloud access are needed.

The pattern matcher is deliberately narrow; it is not EventBridge or SQS emulation. Queue receipt in this harness does not verify AWS IAM, eventual delivery, retries or DLQ behavior. No CloudWatch evidence exists yet.

## Implemented boundary

HTTP API payload v2 only, POST, JSON, 64 KiB decoded body, strict base64/UTF-8, required signature headers. Verification receives the unchanged parsed notification and configured webhook ID at a fixed sandbox endpoint. OAuth and verification each have 3-second deadlines; redirects are rejected. Only explicit verification SUCCESS authenticates. FAILURE returns 401; dependency failures return 503. SDK calls have bounded timeouts and no automatic retries; Lambda timeout is 20 seconds.

After verification: validate a string event type, provider event ID and UTC timestamp before distinguishing supported from unsupported types. Malformed authenticated envelopes return 422, including for otherwise unsupported types. IDs cannot be whitespace-only; configured merchant scope cannot contain the colon delimiter. Provider IDs remain opaque and unchanged. Then check the three exact supported event names, stable bounded identifiers, UTC timestamp, merchant comparison and field-specific normalization. USD decimals are converted with integer arithmetic. Missing or malformed facts remain nullable with reasons; no order, capture, amount, status or full-capture inference. Authenticated unsupported types return 204. Invalid supported envelope returns 422. Every bus entry result must explicitly succeed before HTTP 200; publication ambiguity returns 503. Retried events can be published again; downstream deduplication is a later milestone.

The deployed `gate: () => false` in `src/lambda.ts` deliberately leaves all observations INCOMPLETE. Tests inject a gate only for synthetic READY cases. Before changing that gate, approve signed sandbox evidence for the exact event name, resource type, resource version and adapter behavior. Never enable a generic READY toggle or treat fixtures as provider evidence. Pending/declined absent optional facts conservatively remain INCOMPLETE in this slice.

Runtime schemas validate normalized details independently in the mock consumer. A real reconciliation consumer must apply the same schema plus configured scope, correlation rules and business checks in milestone 3. No worker, ledger, order writes, notifications or paid reconciliation exists here.

## Infrastructure choice and local validation

SAM packages the small TypeScript Lambda with esbuild and keeps the AWS resources in one reviewable template. It fits the approved AWS service path without a second application framework. [SAM TypeScript packaging](https://docs.aws.amazon.com/serverless-application-model/latest/developerguide/serverless-sam-cli-using-build-typescript.html).

`template.yaml` describes one HTTP API route, one Lambda, custom classic EventBridge bus/rule, reconciliation standard SQS queue, distinct standard target delivery DLQ, resource-scoped queue policies and a seven-day Lambda log group. Queue retention is 14 days; target retries are explicit at 24 hours / 185 attempts. No worker redrive DLQ is attached until a worker exists. Source/type/schema/environment rule filtering routes INCOMPLETE observations too. SQS policies restrict EventBridge sends to this rule and use one queue ARN per policy statement. The receiver can publish only to this bus and read only the configured secret. The template uses SQS-managed encryption and denies insecure queue transport.

The HTTP API limits requests to 2 per second with a burst of 5. The function reserves two concurrent executions by default. For an account that cannot retain AWS's required minimum of 10 unreserved executions, deploy with `ReserveFunctionConcurrency=false` to omit that reservation while retaining the API throttle. Do not request a quota increase for this sandbox test.

With AWS SAM CLI and cfn-lint installed:

```sh
SAM_CLI_TELEMETRY=0 sam validate --lint --template template.yaml
PATH="$PWD/node_modules/.bin:$PATH" sam build --build-dir "$WC_PAYMENT_DEV_ROOT/issue-5/sam-build" --cache-dir "$WC_PAYMENT_DEV_ROOT/issue-5/sam-cache"
```

Use a dedicated development root for temporary tool environments, caches, build outputs and demo evidence. CI retains existing repository/workflow checks and runs type checking, tests, bundle build, template assertions and SAM lint. `npm run validate:package -- "$WC_PAYMENT_DEV_ROOT/issue-5/sam-build/template.yaml"` checks that the SAM-built Handler resolves to an exported function without invoking it or contacting AWS. CI runs this check on its SAM output. These checks do not prove deployed behavior.

Deploy the built template, not the source template: `sam deploy --template-file "$SAM_BUILD_DIR/template.yaml" ...`. This keeps the esbuild bundle and SAM-adjusted handler together in the Lambda package.

[PutEvents can silently drop events for a nonexistent bus](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-putevents.html). Deployment must validate the resolved bus/rule and prove queue receipt. [Target DLQ policy and failure semantics](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-rule-dlq.html) also require live acceptance.

## Sandbox follow-up: approval required before deployment

1. Review the template, AWS account/region, least-privilege deployment role, endpoint exposure, expiry and spending limit with Alex. No live deployment is authorized by this issue.
2. After approval, create a dedicated sandbox Secrets Manager secret containing `clientId`, `clientSecret`, `webhookId`, `merchantId`, `merchantScope`. Use the secure service UI or approved secret channel. Supply its ARN as `PayPalSecretArn`; never put secret contents in a template, CLI argument, issue, log or Git. A customer-managed KMS key would need an additional scoped decrypt permission. Create/check ignore rules before any `.env.local`; keep it untracked and mode 600. Do not paste private identifiers into shared evidence.
3. Build and inspect the SAM change set; after separate deployment authorization, deploy only this stack. Use its generated HTTP endpoint to register an additional app webhook. Preserve the plugin's own webhook. Resolve the registration/secret ordering by configuring the returned webhook ID before submitting any transactions.
4. Confirm regional/account concurrency quotas allow the configured two reserved executions. Confirm the bus exists, rule is enabled, target/policy reference the intended queues and the secret belongs to the same sandbox app/merchant. Test an app-associated signed event, HTTP response, redacted receiver log and queue receipt. Use a controlled target-permission failure to verify the delivery DLQ only if separately approved. Restore permissions afterward.
5. Record evidence for each selected event and actual plugin version; absent DECLINED or PENDING evidence remains an open gate. Approve adapter changes separately. Never interpret a failed checkout as proof of a declined capture webhook.

For controlled low-volume testing, propose a $5 budget alert and a same-day teardown checkpoint before deployment. Alerts and throttle/concurrency settings are not hard spending caps. Estimate in the selected region using official [API Gateway](https://aws.amazon.com/api-gateway/pricing/), [Lambda](https://aws.amazon.com/lambda/pricing/), [EventBridge](https://aws.amazon.com/eventbridge/pricing/), [SQS](https://aws.amazon.com/sqs/pricing/), [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/) and [CloudWatch](https://aws.amazon.com/cloudwatch/pricing/) prices; include secret storage, logs, artifact S3 and retries. No NAT, custom domain or always-on compute is requested. The existing store's EC2 costs are separate.

After authorized testing, remove the additional app webhook, stop test traffic, inspect pending queue/DLQ evidence, then delete the task stack and verify resource deletion. Remove only task-owned secret and packaging S3 objects/bucket after retention approval; SAM-managed packaging buckets can outlive a stack. Do not delete the plugin webhook or shared store resources. Seven-day log retention is not an immediate teardown guarantee; verify actual log group removal. Keep sanitized acceptance evidence and document any retained resources.

## Alex's existing dummy WooCommerce store

Use the official **WooCommerce PayPal Payments** plugin; record the actual installed version, WooCommerce version and selected payment mode before testing. Current documentation supports sandbox onboarding or manual sandbox app credentials. Installed configuration remains uninspected.

1. In the dummy store's PayPal Payments setup, open advanced options and enable Sandbox Mode. Connect a sandbox Business account, or manually enter credentials for the sandbox REST app that will also own the additional AWS webhook. Check the connection badge says Sandbox. Keep credentials in the store's authorized secret configuration.
2. Use USD and a fictional test product/order. Use a separate sandbox Personal buyer account. Preserve the plugin's existing notification URL and subscriptions; it owns Woo order updates.
3. Once endpoint deployment is authorized and complete, register an additional webhook on the **same app**, with the AWS HTTPS URL and exactly PENDING/DECLINED/COMPLETED if available. Keep its webhook ID distinct from client ID, provider event ID and the plugin webhook ID. Verify selected event availability in that actual app; do not substitute DENIED.
4. Only after test authorization, place one synthetic sandbox order and compare signed notification, receiver outcome, queue receipt and Woo order evidence. Confirm capture ID, PayPal order ID, gross total, status and plugin metadata privately. Share only sanitized facts. Exercise pending/declined only through documented app-supported scenarios; leave unavailable events unverified.

Sources: [Woo sandbox account setup](https://woocommerce.com/document/woocommerce-paypal-payments/account-setup-and-onboarding/), [plugin webhook settings](https://woocommerce.com/document/woocommerce-paypal-payments/plugin-settings-guide/), [PayPal app subscriptions](https://developer.paypal.com/api/rest/webhooks/), [event catalog](https://developer.paypal.com/api/rest/webhooks/event-names/).

PayPal simulator events cannot pass the postback verification endpoint used here. They must not be used as authenticated sandbox acceptance or bypass signature verification. [Simulator limitation](https://developer.paypal.com/api/rest/webhooks/simulator).

## Safe CloudWatch observations

Receiver logs include component, environment, statusCode, bounded outcome and SHA-256 hashes of scoped correlation and causation identities after normalization. The first groups a capture (or event fallback); the second groups provider-event retries. Lambda's platform request ID distinguishes invocations. No raw body, headers, credentials, buyer fields or exception contents are logged. Normalized bus detail retains only contract facts and is still private operational data.

After deployment, filter receiver log records by `component = receiver`, group/count by `outcome`, and trace repeated hashed correlation/causation values. Inspect delivery health separately with EventBridge FailedInvocations, InvocationsSentToDLQ, InvocationsFailedToBeSentToDLQ and queue depth/age. A receiver 200 proves only accepted publication, not delivery or payment. No metric alarm/notification recipient has been provisioned; choose monitoring ownership during sandbox authorization.
