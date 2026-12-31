import { createHash } from "node:crypto";
import {
  Config,
  RepresentationGate,
  envelope,
  id,
  scope,
  normalize,
  providerTypes,
  record,
} from "./contracts.js";
export type ApiEvent = {
  version?: string;
  headers?: Record<string, string | undefined>;
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: { http?: { method?: string }; requestId?: string };
};
export type PublishEntry = {
  Source: string;
  DetailType: string;
  Detail: string;
  EventBusName: string;
};
export type PublishResult = {
  FailedEntryCount?: number;
  Entries?: { EventId?: string; ErrorCode?: string; ErrorMessage?: string }[];
};
export type Dependencies = {
  verify: (
    event: Record<string, unknown>,
    headers: Record<string, string>,
  ) => Promise<boolean>;
  publish: (entry: PublishEntry) => Promise<PublishResult>;
  now: () => string;
  gate: RepresentationGate;
  log: (entry: Record<string, unknown>) => void;
};
export const signatureHeaders = [
  "paypal-auth-algo",
  "paypal-cert-url",
  "paypal-transmission-id",
  "paypal-transmission-sig",
  "paypal-transmission-time",
];
export function receiver(config: Config, deps: Dependencies) {
  scope.parse(config.merchantScope);
  id.parse(config.merchantId);
  id.parse(config.busName);
  return async (event: ApiEvent) => {
    let correlation: string | undefined;
    let causation: string | undefined;
    const respond = (statusCode: number, outcome: string) => {
      deps.log({
        component: "receiver",
        environment: "sandbox",
        statusCode,
        outcome,
        ...(correlation ? { correlationId: correlation } : {}),
        ...(causation ? { causationId: causation } : {}),
      });
      return {
        statusCode,
        headers: { "content-type": "application/json" },
        body: statusCode === 204 ? "" : JSON.stringify({ outcome }),
      };
    };
    if (event.version !== "2.0") return respond(400, "invalid_adapter_event");
    if (event.requestContext?.http?.method !== "POST")
      return respond(405, "method_not_allowed");
    const headers: Record<string, string> = {};
    for (const [k, v] of Object.entries(event.headers ?? {})) {
      const key = k.toLowerCase();
      if (headers[key] !== undefined) return respond(400, "ambiguous_headers");
      if (v !== undefined) headers[key] = v;
    }
    if (!/^application\/json(?:\s*;|$)/i.test(headers["content-type"] ?? ""))
      return respond(415, "json_required");
    if (typeof event.body !== "string") return respond(400, "body_required");
    if (event.body.length > 90000) return respond(413, "body_too_large");
    let bytes: Buffer;
    if (event.isBase64Encoded) {
      if (
        !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
          event.body,
        )
      )
        return respond(400, "invalid_base64");
      bytes = Buffer.from(event.body, "base64");
    } else bytes = Buffer.from(event.body, "utf8");
    if (bytes.length > 65536) return respond(413, "body_too_large");
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw Error();
    } catch {
      return respond(400, "invalid_json");
    }
    if (
      signatureHeaders.some(
        (k) => !headers[k]?.trim() || headers[k].length > 1024,
      )
    )
      return respond(400, "signature_headers_required");
    try {
      if (!(await deps.verify(raw, headers)))
        return respond(401, "invalid_signature");
    } catch {
      return respond(503, "verification_unavailable");
    }
    const parsedEnvelope = envelope.safeParse(raw);
    if (!parsedEnvelope.success) return respond(422, "invalid_envelope");
    if (!providerTypes.includes(parsedEnvelope.data.event_type))
      return respond(204, "unsupported_event");
    const merchant = record(record(raw.resource).payee).merchant_id;
    if (merchant !== undefined && merchant !== config.merchantId)
      return respond(401, "merchant_mismatch");
    let detail;
    try {
      detail = normalize(raw, config, deps.now(), deps.gate);
    } catch {
      return respond(422, "invalid_observation");
    }
    // Hash scoped identity for logs; provider identifiers remain only in normalized bus detail.
    correlation = createHash("sha256")
      .update(detail.correlationId)
      .digest("hex");
    causation = createHash("sha256")
      .update(`sandbox:${config.merchantScope}:${detail.causationId}`)
      .digest("hex");
    const body = JSON.stringify(detail);
    if (Buffer.byteLength(body) > 8192) return respond(422, "detail_too_large");
    try {
      const result = await deps.publish({
        Source: "wc-payment.paypal",
        DetailType: `${detail.eventType}.v1`,
        Detail: body,
        EventBusName: config.busName,
      });
      const entry = result.Entries?.[0];
      if (
        result.FailedEntryCount !== 0 ||
        result.Entries?.length !== 1 ||
        !entry?.EventId ||
        entry.ErrorCode ||
        entry.ErrorMessage
      )
        return respond(503, "publication_failed");
    } catch {
      return respond(503, "publication_unavailable");
    }
    return respond(
      200,
      detail.validation === "READY"
        ? "published_ready"
        : "published_incomplete",
    );
  };
}
