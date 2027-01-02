# Private WooCommerce HTTPS verification

Issue #21. This is a time-boxed check of the existing WooCommerce sandbox through AWS Systems Manager Session Manager. The AWS worker deployment and the exact reconciliation match are separate verification steps.

## Install and verify the local client

1. Check the Ubuntu architecture with `dpkg --print-architecture`. Download the matching Debian package and detached package signature from the [official AWS signing guide](https://docs.aws.amazon.com/systems-manager/latest/userguide/install-plugin-linux-verify-signature.html). Use a private task directory and a dedicated GPG home there.
2. Import the public key published in that guide. Check the primary fingerprint against the value published in the AWS signing guide. Verify the detached signature against the exact downloaded file. Check the package name and architecture using `dpkg-deb -f`.
3. Unpack the verified package with `dpkg-deb -x session-manager-plugin.deb unpacked`. Locate the executable under the unpacked vendor directory and add its containing directory to `PATH` for the current command or shell. Run `session-manager-plugin --version`. The verified test used version 1.2.936.0 on Ubuntu amd64 and needed no sudo or system installation.
4. Use the existing sandbox profile to verify STS authentication and the target's managed-instance status. Verify that the profile can start the approved SSM interactive command and port-forwarding documents for the target. SSM is the access boundary for the private listeners. [Session Manager port forwarding](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-sessions-start.html#sessions-start-port-forwarding)

## Prepare temporary HTTPS on EC2

Use an authorized SSM command session. Keep configuration in an exclusive, root-owned temporary directory on the host and an exclusive temporary directory in the existing WordPress container. Record the target container, private Docker bridge address and gateway, temporary process IDs, and expiry in the task control files. Confirm the existing site's HTTP URL returns 200 and confirm both temporary host and container ports are unused. Use two distinct, fixed test ports.

1. Run a second Apache process inside the existing container with a separate config, PID file, and runtime directory. Reuse the existing Apache PHP module, WordPress document root, and container environment. Enable SSL, rewrite, headers, host authorization, and the minimal modules needed to serve PHP and static assets. Validate this config with `apache2 -t -f "$WC_TEST_APACHE_CONFIG"` before starting it. Use a 90-minute process timeout. The original Apache process, Docker port mappings, and WordPress site settings are outside this operation.
2. Generate a one-day private CA and server certificate in the temporary container directory using OpenSSL. Set CA basic constraints to `CA:TRUE,pathlen:0` and CA key usage to certificate signing. Set the server certificate to `CA:FALSE`, extended usage `serverAuth`, and separate DNS SANs for the private REST and owner admin names. Protect both private keys and remove the CA signing key after issuing the server certificate. Keep the server key inside the container and transfer only the public CA file over SSM to the intended clients. Use private trust scoped to the client or browser profile. [OpenSSL request configuration](https://docs.openssl.org/3.5/man1/openssl-req/)
3. Bind the Apache HTTPS virtual hosts on the container's private address. At both virtual hosts require the Docker host bridge gateway as the source and reject unexpected Host headers. Publish no Docker port. Run a byte-transparent TCP relay on the EC2 host bound only to IPv4 loopback for those two ports. Have it connect to the matching private container ports. TLS terminates in Apache inside the container. Run the relay with the same timeout. No security group or IAM changes are involved.
4. Scope PHP configuration to the temporary Apache process. Require native HTTPS and one of the two private hosts before defining `WP_HOME` and `WP_SITEURL` to that request's fixed HTTPS origin. Disable cron on these listeners. Set `Cache-Control: private, no-store`, disable request and PHP error logging on the temporary process, and keep response bodies and auth headers outside verification output. [WordPress HTTPS](https://developer.wordpress.org/advanced-administration/security/https/)
5. Register rollback immediately after startup. Remove the exact temporary files at expiry even if the process timeout has already stopped both listeners.

### REST route

On the order virtual host, allow only the literal GET request target `/wp-json/wc/v3/orders/{approved-test-id}` and a Basic authorization header. Reject other routes, all other methods, request bodies, the method-override header, and any client-supplied query string. Use a server-side rewrite to the WooCommerce REST front controller with the fixed route and fields below. Bind a single approved numeric order ID only after its scope is confirmed. Use a fictional order ID during pre-key testing.

```text
rest_route=/wc/v3/orders/{approved-test-id}
_fields=id,payment_method,transaction_id,status,date_paid_gmt,total,currency,meta_data
include_meta[]=_wpg_paypal_order_id
```

Reject unexpected or duplicate metadata in the worker-side comparison. An absent metadata field blocks the comparison. Confirm the single-order endpoint applies key projection before relying on it. [Woo Orders API](https://developer.woocommerce.com/docs/apis/rest-api/v3/orders/) · [Woo metadata filtering](https://woocommerce.github.io/code-reference/files/woocommerce-includes-rest-api-controllers-version3-class-wc-rest-controller.html)

### Owner admin route

Use the second TLS listener exclusively for the owner. Permit WordPress login, admin, and the required WordPress and WooCommerce static assets. Reject the order REST route. Test that unauthenticated access to the Woo key screen redirects to login on the same private HTTPS origin, then check the login forms and their submission origins with redirects disabled. The owner signs in and creates the temporary **Read** key only after that verification. Send any resulting credential through the approved secret channel. [Woo REST key setup](https://developer.woocommerce.com/docs/apis/rest-api/authentication)

## Forward and verify

Start separate SSM port-forwarding sessions for REST and owner admin using the access approved for the sandbox. Use the same local and remote port for each session, and confirm each local listener is loopback-only. Configure the client to trust only the test CA for this request and to verify the private hostname. Keep redirects disabled. Run a session only while actively verifying or using owner admin. The expected fixture responses are 401 without authentication, 404 for another order or admin route, 405 for POST, and 400 for a method override or query string. Fictional invalid Basic credentials should reach WooCommerce and fail with its API error. Verify that the original public HTTP demo still returns 200.

For owner admin, import the test CA into a dedicated browser profile only. Connect to the private admin origin from the client running the forward. Verify that origin and its certificate before signing in. Select **WooCommerce → Settings → Advanced → REST API** and create a temporary key with **Read** permission. Close the session and delete the temporary browser profile after use.

With separately approved credentials and a single approved retained order, compare Woo `transaction_id` to the PayPal capture ID and `_wpg_paypal_order_id` to the PayPal order ID. Compare the verified Woo order reference and its order key privately when required by the reviewed mapping. Require the configured gateway, paid status, populated UTC paid timestamp, and full matching gross total and currency. Record booleans only. A declined event with no exact Woo attempt evidence stays in review. [PayPal capture GET](https://developer.paypal.com/api/payments/v2/captures-get) · [PayPal order GET](https://developer.paypal.com/api/orders/v2/orders-get)

## Authorized retained-order probe

Replace the fictional allowlist only for the approved case window. Resolve one Woo candidate for each approved sandbox checkout under a read-only transaction. Keep the selected IDs within private runtime configuration and transfer them to the test client only through an encrypted in-memory exchange. Render the two exact numeric paths and run `apache2 -t` before gracefully reloading the temporary server. Leave the administrator virtual host in service during the reload. Check both exact routes without credentials and with fictional invalid Basic credentials. Confirm that Woo rejects the invalid credentials and that the old fixture route is closed.

Start an authenticated request only after the owner confirms storage and the test is explicitly authorized. Fetch the approved sandbox secret through the named AWS profile. Parse the approved Woo API credential fields in memory. Construct the HTTP Basic header in the HTTPS client process. Keep credentials out of arguments, files, terminal output, and request logs. Verify the certificate against the scoped private CA and hostname. Use a loopback connection to the SSM forward, a response size limit, and explicit handling of denied or unexpected HTTP results.

Run the first authenticated probe in Woo-only mode. Both orders must return HTTP 200 with the full fixed projection before the probe reports success. Transport, parsing, HTTP and projection failures exit nonzero with a sanitized message. Provider comparisons are unknown in Woo-only mode.

Retained queue reads default to off. When exact provider facts are otherwise unavailable, obtain separate approval for an exact CloudFormation stack, queue URL and ARN, and merchant scope. Require both the provider opt-in flag and a private approval file. Verify that the approved stack resolves the approved queue and reject provider observations outside the approved merchant scope. Check for redrive, in-flight processing, and active or transitional Lambda consumers before any receive. Check recent receive activity. Use at most two zero-visibility receives, and retain only comparison facts in memory. A receive can increment the message receive count. Leave receipts and queue settings intact. Compare exact provider IDs to the Woo IDs and publish only match flags. Report separately any missing PayPal order ID, capture ID, amount, currency, representation approval, or Woo-side attempt evidence.

## Projection mismatch and correction

The one-order diagnostic reported HTTP 200 with all eight requested fields and one additional top-level member. It retained field-presence flags and the extra-member count. The extra member's name and values were discarded.

The reviewed correction was applied only for the private order host. At WordPress REST post-dispatch it validates HTTP 200 order responses against the exact GET route, order ID and required field types. It projects eight top-level fields and only the approved metadata key and value. An empty metadata list is valid and preserves absent linkage evidence. A malformed response, duplicate approved metadata entry, or redirect produces a fixed HTTP 502. Upstream HTTP error statuses are preserved. Their bodies and headers are replaced with a fixed error and, for HTTP 401 only, a fixed Basic challenge. The final response filter returns the validated projection after WordPress serialization has added any response links. The client's exact-projection check remains required. [WordPress REST response lifecycle](https://developer.wordpress.org/reference/classes/wp_rest_server/serve_request/)

After separate approval, verify checksums for the module and apply helper. Check the installed temporary loader's baseline checksum and validate both candidate PHP files. Place the module first, then atomically replace only the temporary loader with a version that loads the filter on the private order host. No Apache reload is needed when PHP timestamp validation is enabled. Preserve the original loader for rollback. The dedicated admin host follows the original loader path. Leave the existing expiration and cleanup timer in place.

Verify that unauthorized and invalid-credential requests remain denied, and confirm the private admin login and original public HTTP demo still work. An authenticated retry requires separate authorization and uses the unchanged exact-projection client. Roll back the filter by verifying the installed and backup checksums and restoring the previous loader atomically. The temporary module can remain inert until the existing task cleanup removes its directory.

## Rollback

Close the owner and test SSM forwards. Revoke any issued key under the agreed credential lifecycle. Stop the exact temporary Apache process using its own config and PID file. Stop the exact relay after checking its command path against the recorded task file. Remove their private runtime directories and the temporary client CA and browser profile. Confirm both loopback listeners are gone and the original HTTP demo still returns 200. Preserve only the runbook and sanitized result. The unpacked CLI package can be removed from its local task directory when it is no longer needed.

## Verified sandbox result and closeout

The owner verified the private admin certificate in an isolated Windows browser profile. The private order listener denied requests without credentials, rejected invalid credentials with a fixed error, and blocked disallowed routes, methods, overrides, and client query inputs. The final authenticated probe returned HTTP 200 with the exact eight-field projection for both authorized Woo orders.

- **Completed candidate.** The configured gateway, expected Woo gross total and currency, paid status, and paid timestamp matched the test criteria. Woo returned its transaction ID and the projected PayPal checkout order ID.
- **Declined candidate.** The configured gateway, expected Woo gross total and currency, and cancelled status matched the test criteria. Woo returned no paid timestamp, transaction ID, or projected PayPal checkout order ID. There was no exact Woo attempt evidence to close the decline.
- **Provider linkage.** The probe was Woo-only. Exact PayPal-to-Woo linkage remains unknown for both cases. Issue #21 stays open for provider linkage and a secure worker read path. Issue #25 tracks the Milestone 4 gate.
- **Cleanup.** After all task forwards closed, the temporary HTTPS listeners, relay and Apache test process, configuration, certificate files, and cleanup timer were removed and verified absent on EC2. Neither task port was listening locally, the preflight ingress rules still matched, and the public HTTP demo returned 200. The owner confirmed deletion of the disposable browser profile.
- **Credential retention.** The owner elected to retain the sandbox Woo Read key and its dedicated Secrets Manager entry for the next approved sandbox test. Revoke the Woo key and delete the secret at Milestone 6 teardown or upon an earlier explicit owner request. The temporary HTTPS rollback did not access or change either credential.
