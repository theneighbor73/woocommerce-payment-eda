import { test } from "node:test";
import assert from "node:assert/strict";
import { api, fixture, harness, config, routes } from "./harness.js";
import { detailSchema, normalize, usd } from "../src/contracts.js";
import { receiver } from "../src/receiver.js";
import { paypalVerifier } from "../src/paypal.js";
test("three exact synthetic events verify unchanged, publish and route as INCOMPLETE", async () => {
  const h = await harness();
  try {
    for (const kind of ["PENDING", "DECLINED", "COMPLETED"]) {
      const raw = fixture(kind);
      raw.resource.buyer_email = "fictional@example.invalid";
      assert.equal((await h.run(api(raw))).statusCode, 200);
      const detail: any = h.queue.at(-1);
      assert.equal(detail.validation, "INCOMPLETE");
      assert.deepEqual(detail.missingFacts, ["REPRESENTATION_UNVERIFIED"]);
      assert.equal(detail.amount.minorUnits, "1250");
      assert.equal(detail.causationId, raw.id);
      assert.equal(
        detail.correlationId,
        "sandbox:sample-merchant:SAMPLE-CAPTURE",
      );
      assert.deepEqual(h.verificationBodies.at(-1)!.webhook_event, raw);
      assert.equal(h.verificationBodies.at(-1)!.webhook_id, "SAMPLE-WEBHOOK");
      assert.ok(!JSON.stringify(h.publications).includes("buyer_email"));
    }
    assert.equal(h.queue.length, 3);
    assert.ok(!JSON.stringify(h.logs).includes("SAMPLE-CAPTURE"));
    assert.ok(!JSON.stringify(h.logs).includes("SAMPLE-SIGNATURE"));
  } finally {
    await h.close();
  }
});

test("authenticated sparse PENDING stays incomplete and routes without terminal facts", async () => {
  const h = await harness();
  try {
    const raw = fixture("PENDING");
    raw.resource = { status: "PENDING" };

    const response = await h.run(api(raw));

    assert.equal(response.statusCode, 200);
    assert.deepEqual(JSON.parse(response.body), {
      outcome: "published_incomplete",
    });
    assert.equal(h.verificationBodies.length, 1);
    assert.deepEqual(h.verificationBodies[0]?.webhook_event, raw);
    assert.equal(h.verificationBodies[0]?.webhook_id, "SAMPLE-WEBHOOK");

    assert.equal(h.publications.length, 1);
    const publication = h.publications[0]!;
    assert.equal(publication.Source, "wc-payment.paypal");
    assert.equal(publication.DetailType, "paypal.capture.pending.v1");
    assert.equal(publication.EventBusName, config.busName);
    assert.ok(routes(publication));

    const detail = detailSchema.parse(JSON.parse(publication.Detail));
    assert.equal(detail.eventType, "paypal.capture.pending");
    assert.equal(detail.captureStatus, "PENDING");
    assert.equal(detail.captureId, null);
    assert.equal(detail.paypalOrderId, null);
    assert.equal(detail.amount, null);
    assert.equal(detail.finalCapture, null);
    assert.equal(detail.validation, "INCOMPLETE");
    assert.deepEqual([...detail.missingFacts].sort(), [
      "CAPTURE_UNAVAILABLE",
      "LINKAGE_UNAVAILABLE",
      "MERCHANT_UNAVAILABLE",
      "PAYMENT_FACTS_UNAVAILABLE",
      "REPRESENTATION_UNVERIFIED",
    ]);
    assert.equal("terminalOutcome" in detail, false);
    assert.equal(h.queue.length, 1);
  } finally {
    await h.close();
  }
});

test("signature and dependency failures never publish", async () => {
  const h = await harness();
  try {
    h.control.verification = "FAILURE";
    assert.equal((await h.run(api())).statusCode, 401);
    h.control.verification = "UNKNOWN";
    assert.equal((await h.run(api())).statusCode, 503);
    h.control.verifyStatus = 500;
    assert.equal((await h.run(api())).statusCode, 503);
    h.control.verifyStatus = 200;
    h.control.oauthStatus = 401;
    assert.equal((await h.run(api())).statusCode, 503);
    assert.equal(h.publications.length, 0);
  } finally {
    await h.close();
  }
});
test("bus entry failure and transport ambiguity return 503; retry is published again", async () => {
  const h = await harness();
  try {
    h.control.busFailure = true;
    assert.equal((await h.run(api())).statusCode, 503);
    assert.equal(h.queue.length, 0);
    h.control.busFailure = false;
    h.control.busThrow = true;
    assert.equal((await h.run(api())).statusCode, 503);
    h.control.busThrow = false;
    assert.equal((await h.run(api())).statusCode, 200);
    assert.equal((await h.run(api())).statusCode, 200);
    assert.equal(h.queue.length, 2);
  } finally {
    await h.close();
  }
});
test("all malformed PutEvents results fail closed", async () => {
  for (const result of [
    {},
    { FailedEntryCount: 0 },
    { FailedEntryCount: 0, Entries: [] },
    { FailedEntryCount: 0, Entries: [{}] },
    {
      FailedEntryCount: 0,
      Entries: [{ EventId: "sample", ErrorCode: "failure" }],
    },
    { FailedEntryCount: 1, Entries: [{ EventId: "sample" }] },
    {
      FailedEntryCount: 0,
      Entries: [{ EventId: "sample" }, { EventId: "other" }],
    },
  ]) {
    const run = receiver(config, {
      verify: async () => true,
      publish: async () => result,
      now: () => "2027-01-01T00:00:01Z",
      gate: () => false,
      log: () => {},
    });
    assert.equal((await run(api())).statusCode, 503);
  }
});
test("API adapter rejects boundary failures and decodes base64", async () => {
  const h = await harness();
  try {
    const cases: [any, number][] = [
      [{ ...api(), version: "1.0" }, 400],
      [{ ...api(), requestContext: { http: { method: "GET" } } }, 405],
      [{ ...api(), headers: {} }, 415],
      [{ ...api(), body: null }, 400],
      [{ ...api(), body: "{" }, 400],
      [{ ...api(), body: "[]" }, 400],
      [{ ...api(), body: "x".repeat(65537) }, 413],
      [{ ...api(), isBase64Encoded: true, body: "%%%=" }, 400],
      [
        {
          ...api(),
          headers: { ...api().headers, "paypal-transmission-sig": "" },
        },
        400,
      ],
    ];
    for (const [request, status] of cases)
      assert.equal((await h.run(request)).statusCode, status);
    assert.equal(h.publications.length, 0);
    const request = api();
    request.body = Buffer.from(request.body!).toString("base64");
    request.isBase64Encoded = true;
    assert.equal((await h.run(request)).statusCode, 200);
  } finally {
    await h.close();
  }
});
test("authenticated scope, malformed envelope and incomplete observations", async () => {
  const h = await harness();
  try {
    for (const kind of ["DENIED", "REFUNDED", "REVERSED"])
      assert.equal((await h.run(api(fixture(kind)))).statusCode, 204);
    const wrong = fixture();
    wrong.resource.payee.merchant_id = "OTHER-MERCHANT";
    assert.equal((await h.run(api(wrong))).statusCode, 401);
    const bad = fixture();
    delete bad.id;
    assert.equal((await h.run(api(bad))).statusCode, 422);
    bad.id = "bad\nidentifier";
    assert.equal((await h.run(api(bad))).statusCode, 422);
    assert.equal(h.publications.length, 0);
    const missing = fixture("DECLINED");
    missing.resource = {};
    assert.equal((await h.run(api(missing))).statusCode, 200);
    const d: any = h.queue.at(-1);
    assert.equal(d.captureId, null);
    assert.equal(d.captureStatus, null);
    assert.equal(d.amount, null);
    assert.equal(
      d.correlationId,
      "sandbox:sample-merchant:SAMPLE-EVENT-DECLINED",
    );
  } finally {
    await h.close();
  }
});
test("event-specific gate, contradictory and malformed facts", () => {
  for (const kind of ["PENDING", "DECLINED", "COMPLETED"])
    assert.equal(
      normalize(fixture(kind), config, "2027-01-01T00:00:01Z", () => true)
        .validation,
      "READY",
    );
  const f = fixture();
  f.resource.status = "PENDING";
  f.resource.final_capture = "true";
  f.resource.amount = { value: "1e3", currency_code: "USD" };
  const d = normalize(f, config, "2027-01-01T00:00:01Z", () => true);
  assert.equal(d.validation, "INCOMPLETE");
  assert.ok(d.missingFacts.includes("STATUS_CONTRADICTORY"));
  assert.equal(d.finalCapture, null);
  assert.equal(d.amount, null);
  const missing = fixture();
  delete missing.resource_version;
  assert.equal(
    normalize(missing, config, "2027-01-01T00:00:01Z", () => true).validation,
    "INCOMPLETE",
  );
  const detail = normalize(
    fixture(),
    config,
    "2027-01-01T00:00:01Z",
    () => true,
  );
  assert.ok(!detailSchema.safeParse({ ...detail, schemaVersion: 2 }).success);
  assert.ok(
    !detailSchema.safeParse({ ...detail, environment: "live" }).success,
  );
});
test("USD money is exact and bounded", () => {
  for (const value of ["12.50", "12.5"])
    assert.deepEqual(usd({ value, currency_code: "USD" }), {
      minorUnits: "1250",
      currency: "USD",
      exponent: 2,
    });
  for (const value of [
    "0",
    "0.00",
    "-1",
    "1.001",
    "1e3",
    " 1.00",
    "01.00",
    "99999999999999999",
  ])
    assert.equal(usd({ value, currency_code: "USD" }), null);
  assert.equal(usd({ value: "1", currency_code: "EUR" }), null);
});
test("routing pattern excludes unrelated sources, types, schemas and environments", () => {
  const d = normalize(fixture(), config, "2027-01-01T00:00:01Z", () => false);
  const e = {
    Source: "wc-payment.paypal",
    DetailType: "paypal.capture.completed.v1",
    Detail: JSON.stringify(d),
    EventBusName: "sample-bus",
  };
  assert.ok(routes(e));
  assert.ok(!routes({ ...e, Source: "other" }));
  assert.ok(!routes({ ...e, DetailType: "paypal.capture.denied.v1" }));
  assert.ok(
    !routes({ ...e, Detail: JSON.stringify({ ...d, schemaVersion: 2 }) }),
  );
  assert.ok(
    !routes({ ...e, Detail: JSON.stringify({ ...d, environment: "live" }) }),
  );
});
test("verification endpoint is fixed to sandbox or explicit loopback tests", () => {
  assert.throws(() =>
    paypalVerifier(
      { clientId: "sample", clientSecret: "sample", webhookId: "sample" },
      fetch,
      "https://example.com",
    ),
  );
});

test("UTF-8, header ambiguity, UTC envelope and malformed provider facts", async () => {
  const h = await harness();
  try {
    const invalidUtf8 = {
      ...api(),
      isBase64Encoded: true,
      body: Buffer.from([0xff]).toString("base64"),
    };
    assert.equal((await h.run(invalidUtf8)).statusCode, 400);
    const duplicate = api();
    duplicate.headers!["PAYPAL-TRANSMISSION-ID"] = "OTHER";
    assert.equal((await h.run(duplicate)).statusCode, 400);
    const badTime = fixture();
    badTime.create_time = "not-a-time";
    assert.equal((await h.run(api(badTime))).statusCode, 422);
    const malformed = fixture();
    malformed.resource.id = { buyer: "fictional@example.invalid" };
    malformed.resource.status = ["COMPLETED"];
    assert.equal((await h.run(api(malformed))).statusCode, 200);
    const d: any = h.queue.at(-1);
    assert.equal(d.captureId, null);
    assert.equal(d.captureStatus, null);
    assert.ok(d.missingFacts.includes("MALFORMED_FACT"));
    const mixedCase = api();
    mixedCase.headers = Object.fromEntries(
      Object.entries(mixedCase.headers!).map(([k, v]) => [k.toUpperCase(), v]),
    );
    assert.equal((await h.run(mixedCase)).statusCode, 200);
  } finally {
    await h.close();
  }
});

test("authenticated malformed envelopes return 422 without publication or raw logs", async () => {
  const h = await harness();
  try {
    for (const field of ["event_type", "id", "create_time"]) {
      for (const value of [
        undefined,
        null,
        "",
        "   ",
        42,
        {},
        [],
        { toString: null },
        ["PAYMENT.CAPTURE.COMPLETED"],
      ]) {
        const raw = fixture();
        raw[field] = value;
        const response = await h.run(api(raw));
        assert.equal(
          response.statusCode,
          422,
          `${field}: ${JSON.stringify(value)}`,
        );
        assert.deepEqual(h.logs.at(-1), {
          component: "receiver",
          environment: "sandbox",
          statusCode: 422,
          outcome: "invalid_envelope",
        });
      }
    }
    for (const type of ["PAYMENT.CAPTURE.DENIED", "PAYMENT.CAPTURE.REFUNDED"]) {
      const raw = fixture();
      raw.event_type = type;
      assert.equal((await h.run(api(raw))).statusCode, 204);
      raw.id = " ";
      assert.equal((await h.run(api(raw))).statusCode, 422);
    }
    assert.equal(h.publications.length, 0);
    assert.equal(h.queue.length, 0);
  } finally {
    await h.close();
  }
});
test("request limits and signature ordering are preserved", async () => {
  const h = await harness();
  try {
    const firstVerificationCount = h.verificationBodies.length;

    const encodedBodyTooLarge = api();
    encodedBodyTooLarge.body = "x".repeat(90001);
    assert.equal((await h.run(encodedBodyTooLarge)).statusCode, 413);
    assert.equal(h.verificationBodies.length, firstVerificationCount);

    const signatureHeaderTooLarge = api();
    signatureHeaderTooLarge.headers!["paypal-transmission-sig"] = "x".repeat(
      1025,
    );
    assert.equal((await h.run(signatureHeaderTooLarge)).statusCode, 400);
    assert.equal(h.verificationBodies.length, firstVerificationCount);

    const invalidEnvelope = fixture();
    delete invalidEnvelope.id;
    assert.equal((await h.run(api(invalidEnvelope))).statusCode, 422);
    assert.equal(h.verificationBodies.length, firstVerificationCount + 1);

    const unsupportedEvent = fixture("REFUNDED");
    assert.equal((await h.run(api(unsupportedEvent))).statusCode, 204);
    assert.equal(h.verificationBodies.length, firstVerificationCount + 2);
    assert.equal(h.publications.length, 0);
  } finally {
    await h.close();
  }
});

test("base64 body over the decoded limit is rejected before verification or publication", async () => {
  const h = await harness();
  try {
    const targetDecodedLength = 65537;
    const jsonPrefix = '{"padding":"';
    const jsonSuffix = '"}';
    const paddingLength =
      targetDecodedLength - Buffer.byteLength(jsonPrefix + jsonSuffix);
    const decodedJson = `${jsonPrefix}${"x".repeat(paddingLength)}${jsonSuffix}`;
    const request = api();
    request.body = Buffer.from(decodedJson, "utf8").toString("base64");
    request.isBase64Encoded = true;

    assert.equal(Buffer.byteLength(decodedJson, "utf8"), targetDecodedLength);
    assert.ok(request.body.length < 90000);

    const verificationCount = h.verificationBodies.length;
    const response = await h.run(request);

    assert.equal(response.statusCode, 413);
    assert.equal(response.body, JSON.stringify({ outcome: "body_too_large" }));
    assert.equal(h.verificationBodies.length, verificationCount);
    assert.equal(h.publications.length, 0);
    assert.equal(h.queue.length, 0);
    assert.deepEqual(h.logs.at(-1), {
      component: "receiver",
      environment: "sandbox",
      statusCode: 413,
      outcome: "body_too_large",
    });
    assert.ok(!JSON.stringify(h.logs).includes("padding"));
    assert.ok(!JSON.stringify(h.logs).includes(request.body));
  } finally {
    await h.close();
  }
});

test("configured scope is unambiguous while provider identifiers remain opaque", () => {
  const deps = {
    verify: async () => true,
    publish: async () => ({}),
    now: () => "2027-01-01T00:00:01Z",
    gate: () => false,
    log: () => {},
  };
  for (const merchantScope of [" ", "sample:merchant"])
    assert.throws(() => receiver({ ...config, merchantScope }, deps));
  const raw = fixture();
  raw.id = "SAMPLE:EVENT";
  raw.resource.id = "SAMPLE:CAPTURE";
  const detail = normalize(raw, config, "2027-01-01T00:00:01Z", () => false);
  assert.equal(detail.captureId, "SAMPLE:CAPTURE");
  assert.equal(detail.causationId, "SAMPLE:EVENT");
});
