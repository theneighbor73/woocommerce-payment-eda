import { signatureHeaders } from "./receiver.js";
export function paypalVerifier(
  config: { clientId: string; clientSecret: string; webhookId: string },
  fetcher: typeof fetch = fetch,
  base = "https://api-m.sandbox.paypal.com",
) {
  const url = new URL(base);
  if (
    base !== "https://api-m.sandbox.paypal.com" &&
    !(
      url.protocol === "http:" &&
      ["127.0.0.1", "localhost"].includes(url.hostname)
    )
  )
    throw Error("Invalid verification endpoint");
  return async (
    event: Record<string, unknown>,
    headers: Record<string, string>,
  ) => {
    if (signatureHeaders.some((k) => !headers[k])) return false;
    const tokenResponse = await fetcher(`${base}/v1/oauth2/token`, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(3000),
      headers: {
        authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
    if (!tokenResponse.ok) throw Error("OAuth unavailable");
    const token = (await tokenResponse.json()) as { access_token?: unknown };
    if (typeof token.access_token !== "string" || !token.access_token)
      throw Error("Invalid OAuth response");
    const response = await fetcher(
      `${base}/v1/notifications/verify-webhook-signature`,
      {
        method: "POST",
        redirect: "error",
        signal: AbortSignal.timeout(3000),
        headers: {
          authorization: `Bearer ${token.access_token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          auth_algo: headers["paypal-auth-algo"],
          cert_url: headers["paypal-cert-url"],
          transmission_id: headers["paypal-transmission-id"],
          transmission_sig: headers["paypal-transmission-sig"],
          transmission_time: headers["paypal-transmission-time"],
          webhook_id: config.webhookId,
          webhook_event: event,
        }),
      },
    );
    if (!response.ok) throw Error("Verification unavailable");
    const result = (await response.json()) as { verification_status?: unknown };
    if (result.verification_status === "SUCCESS") return true;
    if (result.verification_status === "FAILURE") return false;
    throw Error("Invalid verification response");
  };
}
