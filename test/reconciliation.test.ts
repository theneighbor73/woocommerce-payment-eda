import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import {
  CreateTableCommand,
  DeleteTableCommand,
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, ScanCommand } from "@aws-sdk/lib-dynamodb";
import { normalize, type Detail } from "../src/contracts";
import {
  comparePaid,
  key,
  parseDelivery,
  providerFacts,
} from "../src/reconciliation/contracts";
import { createDynamoLedger } from "../src/reconciliation/dynamo-ledger";
import { createReconciliationWorker } from "../src/reconciliation/worker";

const config = {
  merchantScope: "sample-merchant",
  storeScope: "sample-store",
  gateway: "sample-gateway",
};
const scope = ["sandbox", config.merchantScope];
const timestamp = "2026-01-01T00:00:00Z";
const amount = { minorUnits: "1250", currency: "USD", exponent: 2 } as const;

function event(
  id: string,
  captureId: string,
  status: NonNullable<Detail["captureStatus"]>,
): Detail {
  const kind = status.toLowerCase() as "pending" | "declined" | "completed";
  return {
    schemaVersion: 1,
    eventType: `paypal.capture.${kind}`,
    environment: "sandbox",
    merchantScope: config.merchantScope,
    providerEventId: id,
    captureId,
    paypalOrderId: `order-for-${captureId}`,
    captureStatus: status,
    resourceVersion: "2.0",
    finalCapture: status === "COMPLETED",
    amount,
    validation: "READY",
    missingFacts: [],
    occurredAt: timestamp,
    receivedAt: timestamp,
    correlationId: [...scope, captureId].join(":"),
    causationId: id,
  };
}

function replayAcrossRepresentationGate() {
  const raw = {
    id: "sample-gate-replay",
    create_time: timestamp,
    event_type: "PAYMENT.CAPTURE.COMPLETED",
    resource_version: "2.0",
    resource: {
      id: "sample-gate-capture",
      status: "COMPLETED",
      final_capture: true,
      amount: { value: "12.50", currency_code: "USD" },
      payee: { merchant_id: "sample-payee" },
      supplementary_data: { related_ids: { order_id: "sample-gate-order" } },
    },
  };
  const receiverConfig = {
    merchantScope: config.merchantScope,
    merchantId: "sample-payee",
    busName: "sample-bus",
  };
  return {
    closed: normalize(raw, receiverConfig, timestamp, () => false),
    open: normalize(raw, receiverConfig, "2026-01-02T00:00:00Z", () => true),
  };
}

function body(detail: Detail) {
  return JSON.stringify({
    source: "wc-payment.paypal",
    "detail-type": `${detail.eventType}.v1`,
    detail,
  });
}

function evidence(detail: Detail, orderId = "woo-order") {
  return {
    ...config,
    orderId,
    paypalOrderId: detail.paypalOrderId,
    captureId: detail.captureId,
    status: "processing",
    paidAt: timestamp,
    grossTotal: "12.50",
    currency: "USD",
  };
}

test("ledger keys separate types and tuple boundaries, including opaque Unicode IDs", () => {
  assert.notEqual(
    key("event", ...scope, "same"),
    key("capture", ...scope, "same"),
  );
  assert.notEqual(
    key("order-success", ...scope, "a#b", "c"),
    key("order-success", ...scope, "a", "b#c"),
  );
  assert.notEqual(
    key("event", ...scope, "\ud800"),
    key("event", ...scope, "\ufffd"),
  );
  assert.notEqual(
    key("event", ...scope, "same"),
    key("event", "sandbox", "sample-other", "same"),
  );
});

test("queue boundary rejects unknown contracts and cross-merchant messages", () => {
  const detail = event("boundary-event", "boundary-capture", "PENDING");
  assert.deepEqual(parseDelivery(body(detail), config.merchantScope), detail);
  for (const invalid of [
    body(detail).replace("wc-payment.paypal", "untrusted-source"),
    body(detail).replace("pending.v1", "pending.v2"),
    body(detail).replace('"schemaVersion":1', '"schemaVersion":2'),
    body(detail).replace(
      '"schemaVersion":1',
      '"schemaVersion":1,"extra":"' + "a".repeat(8192) + '"',
    ),
  ]) {
    assert.throws(
      () => parseDelivery(invalid, config.merchantScope),
      /Invalid reconciliation delivery/,
    );
  }
  assert.throws(
    () => parseDelivery(body(detail), "other"),
    /Invalid reconciliation delivery/,
  );
});

test("canonical provider facts stay stable across a representation gate change", () => {
  const { closed, open } = replayAcrossRepresentationGate();
  assert.equal(closed.validation, "INCOMPLETE");
  assert.deepEqual(closed.missingFacts, ["REPRESENTATION_UNVERIFIED"]);
  assert.equal(open.validation, "READY");
  assert.equal(providerFacts(closed), providerFacts(open));
  assert.notEqual(
    providerFacts(open),
    providerFacts({ ...open, amount: { ...amount, minorUnits: "1300" } }),
  );
});

test("paid comparison requires every scoped identity, payment and status fact", () => {
  const completed = event("paid", "capture", "COMPLETED");
  const matching = evidence(completed);
  assert.ok(
    comparePaid(completed, config, {
      ...matching,
      grossTotal: "12.5",
      status: "completed",
    }),
  );
  for (const [field, value] of Object.entries({
    merchantScope: "other",
    storeScope: "other",
    captureId: "other",
    paypalOrderId: "other",
    gateway: "other",
    orderId: "",
    status: "pending",
    paidAt: null,
    grossTotal: "12.49",
    currency: "EUR",
  })) {
    assert.equal(
      comparePaid(completed, config, { ...matching, [field]: value }),
      null,
      field,
    );
  }
});

function signal() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const port = process.env.WC_PAYMENT_DYNAMODB_LOCAL_PORT;
if (
  port &&
  (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535)
) {
  throw new Error("Invalid local DynamoDB port");
}

describe(
  "DynamoDB Local reconciliation",
  { skip: !port, timeout: 20_000 },
  () => {
    const raw = new DynamoDBClient({
      endpoint: `http://127.0.0.1:${port ?? "1"}`,
      region: "us-east-1",
      credentials: { accessKeyId: "local", secretAccessKey: "local" },
    });
    const client = DynamoDBDocumentClient.from(raw);
    const table = `reconciliation-${randomUUID()}`;
    const ledger = createDynamoLedger(client, table);
    let created = false;

    before(async () => {
      await raw.send(
        new CreateTableCommand({
          TableName: table,
          KeySchema: [{ AttributeName: "pk", KeyType: "HASH" }],
          AttributeDefinitions: [{ AttributeName: "pk", AttributeType: "S" }],
          BillingMode: "PAY_PER_REQUEST",
        }),
      );
      created = true;
    });
    after(async () => {
      try {
        if (created)
          await raw.send(new DeleteTableCommand({ TableName: table }));
      } finally {
        client.destroy();
      }
    });

    test("persists passive PENDING, scopes duplicates, preserves conflicts and advances on exact paid evidence", async () => {
      const pending = event("observe-first", "observed-capture", "PENDING");
      const paid = event("paid-next", "observed-capture", "COMPLETED");
      const captureKey = key("capture", ...scope, pending.captureId!);
      let reads = 0;
      const handle = createReconciliationWorker(config, {
        ledger,
        readMappedOrder: async (id) => {
          assert.equal(id, paid.paypalOrderId);
          reads++;
          return evidence(paid, "observe-order");
        },
      });

      assert.deepEqual(await handle(body(pending)), { state: "OBSERVED" });
      const initial = await ledger.capture(captureKey);
      assert.equal(initial?.owner, undefined);
      assert.deepEqual(
        await handle(body({ ...pending, receivedAt: "2026-01-02T00:00:00Z" })),
        { state: "OBSERVED" },
      );
      assert.deepEqual(await ledger.capture(captureKey), initial);
      assert.deepEqual(
        await handle(
          body({ ...pending, amount: { ...amount, minorUnits: "1300" } }),
        ),
        {
          state: "REVIEW_REQUIRED",
          reason: "EVENT_CONTENT_CHANGED",
        },
      );
      assert.equal(reads, 0);
      assert.deepEqual(
        await ledger.observe(
          key("event", ...scope, pending.providerEventId),
          pending,
        ),
        pending,
      );
      const result = await handle(body(paid));
      assert.equal(result.state, "RECONCILED");
      assert.deepEqual(await handle(body(paid)), result);
      assert.equal(
        (await ledger.capture(captureKey))?.firstSeenAt,
        initial?.firstSeenAt,
      );
      assert.equal(reads, 1);
      const late = event("late-decline", "observed-capture", "DECLINED");
      assert.deepEqual(await handle(body(late)), {
        state: "REVIEW_REQUIRED",
        reason: "CAPTURE_STATUS_REQUIRES_VERIFICATION",
      });
      assert.deepEqual((await ledger.capture(captureKey))?.result, result);
    });

    test("a newly READY duplicate reuses the original incomplete disposition", async () => {
      const { closed, open } = replayAcrossRepresentationGate();
      const handle = createReconciliationWorker(config, {
        ledger,
        readMappedOrder: async () =>
          assert.fail("Woo read on incomplete replay"),
      });
      const expected = { state: "REVIEW_REQUIRED", reason: "INCOMPLETE" };
      assert.deepEqual(await handle(body(closed)), expected);
      assert.deepEqual(await handle(body(open)), expected);

      const eventKey = key("event", ...scope, closed.providerEventId);
      assert.deepEqual(await ledger.observe(eventKey, open), closed);
      assert.deepEqual(await ledger.outcome(eventKey), expected);
      assert.equal(
        await ledger.capture(key("capture", ...scope, closed.captureId!)),
        undefined,
      );
      const { Items = [] } = await client.send(
        new ScanCommand({ TableName: table }),
      );
      assert.ok(
        !Items.some(
          (item) =>
            item.pk.startsWith("conflict#") &&
            item.detail?.providerEventId === closed.providerEventId,
        ),
      );
    });

    test("rejects malformed input and holds incomplete or declined evidence away from Woo and paid guards", async () => {
      const handle = createReconciliationWorker(config, {
        ledger,
        readMappedOrder: async () => assert.fail("Woo read"),
      });
      await assert.rejects(
        handle("invalid json"),
        /Invalid reconciliation delivery/,
      );
      const declined = event("decline-only", "declined-capture", "DECLINED");
      await assert.rejects(
        handle(body({ ...declined, merchantScope: "other" })),
        /Invalid reconciliation delivery/,
      );
      assert.deepEqual(await handle(body(declined)), {
        state: "REVIEW_REQUIRED",
        reason: "DECLINED_ATTEMPT_LINK_UNAVAILABLE",
      });
      assert.equal(
        (await ledger.capture(key("capture", ...scope, declined.captureId!)))
          ?.state,
        "OBSERVED",
      );
      const incomplete = {
        ...event("incomplete", "unknown-capture", "COMPLETED"),
        validation: "INCOMPLETE",
        missingFacts: ["REPRESENTATION_UNVERIFIED"],
      } as const;
      assert.deepEqual(
        await handle(
          body({ ...incomplete, missingFacts: [...incomplete.missingFacts] }),
        ),
        {
          state: "REVIEW_REQUIRED",
          reason: "INCOMPLETE",
        },
      );
      assert.equal(
        await ledger.capture(key("capture", ...scope, "unknown-capture")),
        undefined,
      );
      const rows = await client.send(new ScanCommand({ TableName: table }));
      const guards =
        rows.Items?.filter((item) => item.pk.startsWith("order-success#")) ??
        [];
      assert.ok(
        guards.every(
          (guard) =>
            guard.captureKey !== key("capture", ...scope, declined.captureId!),
        ),
      );
    });

    test("racing exact snapshots for distinct captures produce one atomic winner and one review", async () => {
      const captures = [
        event("race-first", "race-capture-a", "COMPLETED"),
        event("race-second", "race-capture-b", "COMPLETED"),
      ];
      let arrived = 0;
      const ready = signal();
      let time = Date.parse(timestamp);
      const handle = createReconciliationWorker(config, {
        ledger,
        now: () => new Date(time),
        readMappedOrder: async (id) => {
          if (++arrived === 2) ready.resolve();
          await ready.promise;
          return evidence(
            captures.find((capture) => capture.paypalOrderId === id)!,
            "race-order",
          );
        },
      });

      const race = await Promise.allSettled(
        captures.map((capture) => handle(body(capture))),
      );
      time += 91_000;
      const results = await Promise.all(
        race.map((result, index) =>
          result.status === "fulfilled"
            ? result.value
            : handle(body(captures[index])),
        ),
      );
      const winner = results.findIndex(
        (result) => result.state === "RECONCILED",
      );
      assert.ok(winner >= 0);
      const winnerKey = key("capture", ...scope, captures[winner].captureId!);
      const loserKey = key(
        "capture",
        ...scope,
        captures[1 - winner].captureId!,
      );
      assert.deepEqual(results[1 - winner], {
        state: "REVIEW_REQUIRED",
        reason: "ORDER_ALREADY_RECONCILED_WITH_DISTINCT_CAPTURE",
        winningCapture: winnerKey,
      });
      assert.equal((await ledger.capture(winnerKey))?.state, "RECONCILED");
      assert.equal((await ledger.capture(loserKey))?.state, "REVIEW_REQUIRED");
      const guardKey = key(
        "order-success",
        ...scope,
        config.storeScope,
        "race-order",
      );
      const guard = (
        await client.send(new ScanCommand({ TableName: table }))
      ).Items?.find((item) => item.pk === guardKey);
      assert.equal(guard?.captureKey, winnerKey);
    });

    test("an expired owner cannot publish any part of a paid transaction after takeover", async () => {
      const completed = event("takeover", "takeover-capture", "COMPLETED");
      let time = Date.parse(timestamp);
      const readStarted = signal();
      const releaseReader = signal();
      const stale = createReconciliationWorker(config, {
        ledger,
        now: () => new Date(time),
        readMappedOrder: async () => {
          readStarted.resolve();
          await releaseReader.promise;
          return evidence(completed, "takeover-order");
        },
      });
      const replacementStarted = signal();
      const releaseReplacement = signal();
      const replacement = createReconciliationWorker(config, {
        ledger,
        now: () => new Date(time),
        readMappedOrder: async () => {
          replacementStarted.resolve();
          await releaseReplacement.promise;
          return evidence(completed, "takeover-order");
        },
      });
      const delivery = body(completed);
      const first = stale(delivery);
      const firstRejected = assert.rejects(first, {
        name: "TransactionCanceledException",
      });
      await readStarted.promise;
      await assert.rejects(replacement(delivery), /Capture claim pending/);
      time += 91_000;
      const second = replacement(delivery);
      await replacementStarted.promise;
      releaseReader.resolve();
      await firstRejected;
      const rows =
        (await client.send(new ScanCommand({ TableName: table }))).Items ?? [];
      assert.ok(
        !rows.some(
          (item) =>
            item.pk ===
            key("order-success", ...scope, config.storeScope, "takeover-order"),
        ),
      );
      assert.equal(
        await ledger.outcome(key("event", ...scope, completed.providerEventId)),
        undefined,
      );
      releaseReplacement.resolve();
      assert.equal((await second).state, "RECONCILED");
    });

    test("a Woo read failure leaves the observation retryable without success or disposition", async () => {
      const completed = event("woo-retry", "retry-capture", "COMPLETED");
      let time = Date.parse(timestamp);
      let reads = 0;
      const handle = createReconciliationWorker(config, {
        ledger,
        now: () => new Date(time),
        readMappedOrder: async () => {
          if (++reads === 1) throw new Error("Synthetic Woo failure");
          return evidence(completed, "retry-order");
        },
      });
      await assert.rejects(handle(body(completed)), /Synthetic Woo failure/);
      assert.equal(
        await ledger.outcome(key("event", ...scope, completed.providerEventId)),
        undefined,
      );
      assert.equal(
        (await ledger.capture(key("capture", ...scope, completed.captureId!)))
          ?.state,
        "IN_PROGRESS",
      );
      time += 91_000;
      assert.equal((await handle(body(completed))).state, "RECONCILED");
      assert.equal(reads, 2);
    });

    test("recovers a committed paid result when the transaction response is lost", async () => {
      const completed = event("lost-response", "lost-capture", "COMPLETED");
      const handle = createReconciliationWorker(config, {
        ledger: {
          ...ledger,
          async finish(...args) {
            await ledger.finish(...args);
            throw new Error("Synthetic lost response");
          },
        },
        readMappedOrder: async () => evidence(completed, "lost-order"),
      });
      const result = await handle(body(completed));
      assert.equal(result.state, "RECONCILED");
      assert.deepEqual(await handle(body(completed)), result);
    });
  },
);
