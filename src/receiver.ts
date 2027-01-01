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

const maximumEncodedBodyLength = 90000;
const maximumDecodedBodyLength = 65536;
const maximumDetailLength = 8192;

function normalizeHeaders(
  requestHeaders: ApiEvent["headers"],
): Record<string, string> | null {
  const headers: Record<string, string> = {};

  for (const [originalName, value] of Object.entries(requestHeaders ?? {})) {
    const name = originalName.toLowerCase();

    if (headers[name] !== undefined) {
      return null;
    }

    if (value !== undefined) {
      headers[name] = value;
    }
  }

  return headers;
}

function decodeRequestBody(
  event: ApiEvent,
):
  | { success: true; bytes: Buffer }
  | { success: false; statusCode: number; outcome: string } {
  if (typeof event.body !== "string") {
    return { success: false, statusCode: 400, outcome: "body_required" };
  }

  if (event.body.length > maximumEncodedBodyLength) {
    return { success: false, statusCode: 413, outcome: "body_too_large" };
  }

  let bytes: Buffer;

  if (event.isBase64Encoded) {
    const isValidBase64 =
      /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(
        event.body,
      );

    if (!isValidBase64) {
      return { success: false, statusCode: 400, outcome: "invalid_base64" };
    }

    bytes = Buffer.from(event.body, "base64");
  } else {
    bytes = Buffer.from(event.body, "utf8");
  }

  if (bytes.length > maximumDecodedBodyLength) {
    return { success: false, statusCode: 413, outcome: "body_too_large" };
  }

  return { success: true, bytes };
}

function parseJsonObject(
  bytes: Buffer,
): { success: true; value: Record<string, unknown> } | { success: false } {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    const value: unknown = JSON.parse(text);

    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      return { success: false };
    }

    return { success: true, value: value as Record<string, unknown> };
  } catch {
    return { success: false };
  }
}

function hasRequiredSignatureHeaders(headers: Record<string, string>) {
  return signatureHeaders.every((name) => {
    const value = headers[name];
    return Boolean(value?.trim()) && value.length <= 1024;
  });
}

function hasSuccessfulPublication(result: PublishResult) {
  const firstEntry = result.Entries?.[0];
  const hasExactlyOneEntry = result.Entries?.length === 1;
  const hasEventId = Boolean(firstEntry?.EventId);
  const hasNoEntryError = !firstEntry?.ErrorCode && !firstEntry?.ErrorMessage;

  return (
    result.FailedEntryCount === 0 &&
    hasExactlyOneEntry &&
    hasEventId &&
    hasNoEntryError
  );
}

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

      const body = statusCode === 204 ? "" : JSON.stringify({ outcome });

      return {
        statusCode,
        headers: { "content-type": "application/json" },
        body,
      };
    };

    // Validate that API Gateway supplied the expected HTTP request shape.
    if (event.version !== "2.0") {
      return respond(400, "invalid_adapter_event");
    }

    if (event.requestContext?.http?.method !== "POST") {
      return respond(405, "method_not_allowed");
    }

    // Normalize header names before checking content type and PayPal metadata.
    const headers = normalizeHeaders(event.headers);

    if (!headers) {
      return respond(400, "ambiguous_headers");
    }

    if (!/^application\/json(?:\s*;|$)/i.test(headers["content-type"] ?? "")) {
      return respond(415, "json_required");
    }

    // Decode and parse the body, while enforcing both encoded and decoded limits.
    const decodedBody = decodeRequestBody(event);

    if (!decodedBody.success) {
      return respond(decodedBody.statusCode, decodedBody.outcome);
    }

    const parsedBody = parseJsonObject(decodedBody.bytes);

    if (!parsedBody.success) {
      return respond(400, "invalid_json");
    }

    const raw = parsedBody.value;

    // Verify the signature before trusting any event envelope fields.
    if (!hasRequiredSignatureHeaders(headers)) {
      return respond(400, "signature_headers_required");
    }

    try {
      const isSignatureValid = await deps.verify(raw, headers);

      if (!isSignatureValid) {
        return respond(401, "invalid_signature");
      }
    } catch {
      return respond(503, "verification_unavailable");
    }

    // Validate the authenticated envelope and stop successfully on unsupported types.
    const parsedEnvelope = envelope.safeParse(raw);

    if (!parsedEnvelope.success) {
      return respond(422, "invalid_envelope");
    }

    const isSupportedEvent = providerTypes.includes(
      parsedEnvelope.data.event_type,
    );

    if (!isSupportedEvent) {
      return respond(204, "unsupported_event");
    }

    // Reject a signed event when it names a different configured merchant.
    const resource = record(raw.resource);
    const payee = record(resource.payee);
    const merchantId = payee.merchant_id;

    if (merchantId !== undefined && merchantId !== config.merchantId) {
      return respond(401, "merchant_mismatch");
    }

    // Convert the provider event into the internal detail contract.
    let detail;

    try {
      const receivedAt = deps.now();
      detail = normalize(raw, config, receivedAt, deps.gate);
    } catch {
      return respond(422, "invalid_observation");
    }

    // Hash scoped identities for logs; provider identifiers stay in bus detail only.
    correlation = createHash("sha256")
      .update(detail.correlationId)
      .digest("hex");
    causation = createHash("sha256")
      .update(`sandbox:${config.merchantScope}:${detail.causationId}`)
      .digest("hex");

    const serializedDetail = JSON.stringify(detail);
    const detailLength = Buffer.byteLength(serializedDetail);

    if (detailLength > maximumDetailLength) {
      return respond(422, "detail_too_large");
    }

    // Publish one event and fail closed on transport or per-entry errors.
    try {
      const publication = await deps.publish({
        Source: "wc-payment.paypal",
        DetailType: `${detail.eventType}.v1`,
        Detail: serializedDetail,
        EventBusName: config.busName,
      });

      if (!hasSuccessfulPublication(publication)) {
        return respond(503, "publication_failed");
      }
    } catch {
      return respond(503, "publication_unavailable");
    }

    const outcome =
      detail.validation === "READY"
        ? "published_ready"
        : "published_incomplete";

    return respond(200, outcome);
  };
}
