import { createHash } from "node:crypto";
import { z } from "zod";
import {
  detailSchema,
  id,
  scope,
  timestamp,
  usd,
  type Detail,
} from "../contracts";

const queueEnvelope = z.object({
  source: z.literal("wc-payment.paypal"),
  "detail-type": z.string(),
  detail: z.unknown(),
});

export const workerConfig = z.object({
  merchantScope: scope,
  storeScope: scope,
  gateway: id,
});

export function parseDelivery(body: string, merchantScope: string): Detail {
  try {
    if (Buffer.byteLength(body) > 32 * 1024) throw new Error();
    const envelope = queueEnvelope.parse(JSON.parse(body));
    if (Buffer.byteLength(JSON.stringify(envelope.detail) ?? "") > 8192) {
      throw new Error();
    }
    const detail = detailSchema.parse(envelope.detail);
    if (
      envelope["detail-type"] !== `${detail.eventType}.v1` ||
      detail.merchantScope !== merchantScope
    ) {
      throw new Error();
    }
    return detail;
  } catch {
    throw new Error("Invalid reconciliation delivery");
  }
}

export function key(kind: string, ...segments: string[]): string {
  // A JSON tuple preserves segment boundaries even for opaque IDs containing delimiters.
  const digest = createHash("sha256")
    .update(JSON.stringify(segments))
    .digest("hex");
  return `${kind}#${digest}`;
}

export function providerFacts(detail: Detail): string {
  // The same authenticated event can receive a new validation verdict when
  // a representation gate opens. Only provider facts identify changed content.
  return JSON.stringify({
    providerEventId: detail.providerEventId,
    eventType: detail.eventType,
    occurredAt: detail.occurredAt,
    captureId: detail.captureId,
    paypalOrderId: detail.paypalOrderId,
    captureStatus: detail.captureStatus,
    resourceVersion: detail.resourceVersion,
    finalCapture: detail.finalCapture,
    amount: detail.amount,
  });
}

export const wooPaidEvidence = z.object({
  merchantScope: scope,
  storeScope: scope,
  orderId: id,
  paypalOrderId: id,
  captureId: id,
  gateway: id,
  status: z.enum(["processing", "completed"]),
  paidAt: timestamp,
  grossTotal: z.string(),
  currency: z.literal("USD"),
});

export function comparePaid(
  detail: Detail,
  config: z.infer<typeof workerConfig>,
  evidence: unknown,
) {
  const woo = wooPaidEvidence.safeParse(evidence);
  if (!woo.success || !detail.amount) return null;

  const order = woo.data;
  const gross = usd({ currency_code: order.currency, value: order.grossTotal });
  const identityMatches =
    order.merchantScope === detail.merchantScope &&
    order.storeScope === config.storeScope &&
    order.paypalOrderId === detail.paypalOrderId &&
    order.captureId === detail.captureId &&
    order.gateway === config.gateway;
  if (!identityMatches || gross?.minorUnits !== detail.amount.minorUnits)
    return null;
  return order;
}
