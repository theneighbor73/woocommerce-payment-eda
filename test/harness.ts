import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { parseDocument } from "yaml";
import { detailSchema } from "../src/contracts.js";
import { receiver, ApiEvent, PublishEntry } from "../src/receiver.js";
import { paypalVerifier } from "../src/paypal.js";
export const config = {
  merchantScope: "sample-merchant",
  merchantId: "SAMPLE-MERCHANT",
  busName: "sample-bus",
};
export function fixture(kind = "COMPLETED"): Record<string, any> {
  return {
    id: `SAMPLE-EVENT-${kind}`,
    create_time: "2027-01-01T00:00:00Z",
    event_type: `PAYMENT.CAPTURE.${kind}`,
    resource_type: "capture",
    resource_version: "2.0",
    resource: {
      id: "SAMPLE-CAPTURE",
      status: kind,
      amount: { value: "12.50", currency_code: "USD" },
      payee: { merchant_id: "SAMPLE-MERCHANT" },
      supplementary_data: { related_ids: { order_id: "SAMPLE-ORDER" } },
      final_capture: true,
    },
  };
}
export function api(raw = fixture()): ApiEvent {
  return {
    version: "2.0",
    requestContext: { http: { method: "POST" } },
    headers: {
      "content-type": "application/json",
      "paypal-auth-algo": "SAMPLE-ALGO",
      "paypal-cert-url": "https://example.com/sample-cert",
      "paypal-transmission-id": "SAMPLE-TRANSMISSION",
      "paypal-transmission-sig": "SAMPLE-SIGNATURE",
      "paypal-transmission-time": "2027-01-01T00:00:00Z",
    },
    body: JSON.stringify(raw),
  };
}
export function template() {
  return parseDocument(readFileSync("template.yaml", "utf8"), {
    customTags: ["Ref", "GetAtt", "Sub", "If"].map((tag) => ({
      tag: `!${tag}`,
      resolve: (value: unknown) => value,
    })),
  }).toJS();
}
// Small matcher for only the exact array-valued pattern in this template, not an AWS emulator.
export function routes(entry: PublishEntry) {
  const pattern = template().Resources.CaptureRule.Properties.EventPattern;
  const detail = JSON.parse(entry.Detail);
  return (
    pattern.source.includes(entry.Source) &&
    pattern["detail-type"].includes(entry.DetailType) &&
    Object.entries(pattern.detail).every(([key, values]) =>
      (values as unknown[]).includes(detail[key]),
    )
  );
}
export async function harness() {
  const publications: PublishEntry[] = [],
    queue: unknown[] = [],
    logs: Record<string, unknown>[] = [],
    verificationBodies: Record<string, any>[] = [];
  const control = {
    verification: "SUCCESS",
    oauthStatus: 200,
    verifyStatus: 200,
    busFailure: false,
    busThrow: false,
  };
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    res.setHeader("content-type", "application/json");
    if (req.url === "/v1/oauth2/token") {
      res.statusCode = control.oauthStatus;
      res.end(JSON.stringify({ access_token: "SAMPLE-LOCAL-TOKEN" }));
      return;
    }
    if (req.url === "/v1/notifications/verify-webhook-signature") {
      verificationBodies.push(JSON.parse(text));
      res.statusCode = control.verifyStatus;
      res.end(JSON.stringify({ verification_status: control.verification }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw Error();
  const verify = paypalVerifier(
    {
      clientId: "SAMPLE-CLIENT",
      clientSecret: "SAMPLE-SECRET",
      webhookId: "SAMPLE-WEBHOOK",
    },
    fetch,
    `http://127.0.0.1:${address.port}`,
  );
  const publish = async (entry: PublishEntry) => {
    if (control.busThrow) throw Error("sample bus failure");
    publications.push(entry);
    if (control.busFailure)
      return {
        FailedEntryCount: 1,
        Entries: [{ ErrorCode: "InternalFailure" }],
      };
    const detail = detailSchema.parse(JSON.parse(entry.Detail));
    if (routes(entry)) queue.push(detail);
    return { FailedEntryCount: 0, Entries: [{ EventId: "SAMPLE-BUS-EVENT" }] };
  };
  const run = receiver(config, {
    verify,
    publish,
    now: () => "2027-01-01T00:00:01Z",
    gate: () => false,
    log: (e) => logs.push(e),
  });
  return {
    run,
    control,
    publications,
    queue,
    logs,
    verificationBodies,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((e) => (e ? reject(e) : resolve()));
        server.closeAllConnections();
      }),
  };
}
