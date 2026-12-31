import { z } from "zod";
export const id = z
  .string()
  .min(1)
  .max(256)
  .refine((value) => value.trim().length > 0, "Blank identifier")
  .regex(/^[^\u0000-\u001f\u007f]+$/);
// Scope is the configured segment of colon-delimited correlation identities.
// Provider identifiers remain opaque and are never trimmed or rewritten.
export const scope = id.refine(
  (value) => !value.includes(":"),
  "Ambiguous scope",
);
export const timestamp = z.string().datetime();
export const kinds = ["pending", "declined", "completed"] as const;
export const providerTypes = kinds.map(
  (k) => `PAYMENT.CAPTURE.${k.toUpperCase()}`,
);
export const reasons = [
  "CAPTURE_UNAVAILABLE",
  "LINKAGE_UNAVAILABLE",
  "PAYMENT_FACTS_UNAVAILABLE",
  "STATUS_UNAVAILABLE",
  "STATUS_CONTRADICTORY",
  "REPRESENTATION_UNVERIFIED",
  "MERCHANT_UNAVAILABLE",
  "FULL_CAPTURE_UNAVAILABLE",
  "MALFORMED_FACT",
] as const;
export const detailSchema = z
  .object({
    schemaVersion: z.literal(1),
    eventType: z.enum([
      "paypal.capture.pending",
      "paypal.capture.declined",
      "paypal.capture.completed",
    ]),
    environment: z.literal("sandbox"),
    merchantScope: scope,
    providerEventId: id,
    captureId: id.nullable(),
    paypalOrderId: id.nullable(),
    captureStatus: z.enum(["PENDING", "DECLINED", "COMPLETED"]).nullable(),
    resourceVersion: id.nullable(),
    finalCapture: z.boolean().nullable(),
    amount: z
      .object({
        minorUnits: z.string().regex(/^[1-9][0-9]{0,17}$/),
        currency: z.literal("USD"),
        exponent: z.literal(2),
      })
      .strict()
      .nullable(),
    validation: z.enum(["READY", "INCOMPLETE"]),
    missingFacts: z.array(z.enum(reasons)),
    occurredAt: timestamp,
    receivedAt: timestamp,
    correlationId: z.string().min(1).max(800),
    causationId: id,
  })
  .strict()
  .superRefine((d, ctx) => {
    if (
      d.correlationId !==
      `sandbox:${d.merchantScope}:${d.captureId ?? d.providerEventId}`
    )
      ctx.addIssue({ code: "custom", message: "Invalid correlation" });
    if (d.causationId !== d.providerEventId)
      ctx.addIssue({ code: "custom", message: "Invalid causation" });
    if ((d.validation === "READY") !== (d.missingFacts.length === 0))
      ctx.addIssue({ code: "custom", message: "Invalid validation" });
    if (
      d.validation === "READY" &&
      (!d.captureId ||
        d.captureStatus !== d.eventType.split(".").at(-1)?.toUpperCase() ||
        !d.resourceVersion)
    )
      ctx.addIssue({ code: "custom", message: "Missing ready facts" });
    if (
      d.validation === "READY" &&
      d.eventType === "paypal.capture.completed" &&
      (!d.paypalOrderId || !d.amount || d.finalCapture !== true)
    )
      ctx.addIssue({ code: "custom", message: "Missing complete facts" });
  });
export type Detail = z.infer<typeof detailSchema>;
export const envelope = z
  .object({ id, create_time: timestamp, event_type: id })
  .passthrough();
export type Config = {
  merchantScope: string;
  merchantId: string;
  busName: string;
};
// Empty in deployed code until signed, event-specific sandbox evidence is approved.
export type RepresentationGate = (
  eventType: string,
  resourceVersion: unknown,
  resourceType: unknown,
) => boolean;
export function usd(value: unknown): Detail["amount"] {
  const a = z
    .object({
      currency_code: z.literal("USD"),
      value: z.string().regex(/^(0|[1-9][0-9]{0,15})(\.[0-9]{1,2})?$/),
    })
    .safeParse(value);
  if (!a.success) return null;
  const [whole, decimal = ""] = a.data.value.split(".");
  const minor = (
    BigInt(whole) * 100n +
    BigInt(decimal.padEnd(2, "0"))
  ).toString();
  if (!/^[1-9][0-9]{0,17}$/.test(minor)) return null;
  return { minorUnits: minor, currency: "USD", exponent: 2 };
}
export function normalize(
  raw: Record<string, unknown>,
  config: Config,
  now: string,
  gate: RepresentationGate,
): Detail {
  const e = envelope.parse(raw),
    kind = e.event_type
      .split(".")
      .at(-1)!
      .toLowerCase() as (typeof kinds)[number];
  const r = record(e.resource),
    related = record(record(r.supplementary_data).related_ids);
  const missing = new Set<(typeof reasons)[number]>();
  function fact(v: unknown, reason: (typeof reasons)[number]) {
    const s = id.safeParse(v);
    if (!s.success) {
      missing.add(reason);
      if (v !== undefined && v !== null) missing.add("MALFORMED_FACT");
      return null;
    }
    return s.data;
  }
  const captureId = fact(r.id, "CAPTURE_UNAVAILABLE"),
    paypalOrderId = fact(related.order_id, "LINKAGE_UNAVAILABLE");
  const version = fact(e.resource_version, "REPRESENTATION_UNVERIFIED");
  if (!gate(e.event_type, e.resource_version, e.resource_type))
    missing.add("REPRESENTATION_UNVERIFIED");
  let status: Detail["captureStatus"] = null;
  if (
    typeof r.status === "string" &&
    ["PENDING", "DECLINED", "COMPLETED"].includes(r.status)
  )
    status = r.status as Detail["captureStatus"];
  else missing.add("STATUS_UNAVAILABLE");
  if (r.status !== undefined && r.status !== kind.toUpperCase())
    missing.add("STATUS_CONTRADICTORY");
  const amount = usd(r.amount);
  if (!amount) {
    missing.add("PAYMENT_FACTS_UNAVAILABLE");
    if (r.amount !== undefined && r.amount !== null)
      missing.add("MALFORMED_FACT");
  }
  const merchant = record(r.payee).merchant_id;
  if (!id.safeParse(merchant).success) missing.add("MERCHANT_UNAVAILABLE");
  const finalCapture =
    typeof r.final_capture === "boolean" ? r.final_capture : null;
  if (r.final_capture !== undefined && finalCapture === null)
    missing.add("MALFORMED_FACT");
  if (kind === "completed" && finalCapture !== true)
    missing.add("FULL_CAPTURE_UNAVAILABLE");
  // Missing optional pending/declined facts remain visible, hence conservatively INCOMPLETE.
  const detail = {
    schemaVersion: 1,
    eventType: `paypal.capture.${kind}`,
    environment: "sandbox",
    merchantScope: config.merchantScope,
    providerEventId: e.id,
    captureId,
    paypalOrderId,
    captureStatus: status,
    resourceVersion: version,
    finalCapture,
    amount,
    validation: missing.size ? "INCOMPLETE" : "READY",
    missingFacts: [...missing],
    occurredAt: e.create_time,
    receivedAt: now,
    correlationId: `sandbox:${config.merchantScope}:${captureId ?? e.id}`,
    causationId: e.id,
  };
  return detailSchema.parse(detail);
}
export function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
