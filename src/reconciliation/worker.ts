import { randomUUID } from "node:crypto";
import type { Detail } from "../contracts";
import {
  comparePaid,
  key,
  parseDelivery,
  providerFacts,
  workerConfig,
} from "./contracts";
import type { Capture, Claim, Ledger, Outcome, ReviewReason } from "./ledger";

type Dependencies = {
  ledger: Ledger;
  // Receives only an exact PayPal order ID. A future adapter must prove the
  // plugin's linkage and return allowlisted, mapped order evidence.
  readMappedOrder: (paypalOrderId: string) => Promise<unknown>;
  now?: () => Date;
};

const leaseMilliseconds = 90_000;

function review(reason: ReviewReason): Outcome {
  return { state: "REVIEW_REQUIRED", reason };
}

function hasFactConflict(capture: Capture, event: Detail): boolean {
  const orderConflict =
    capture.paypalOrderId !== null &&
    event.paypalOrderId !== null &&
    capture.paypalOrderId !== event.paypalOrderId;
  const amountConflict =
    capture.amount !== null &&
    event.amount !== null &&
    capture.amount.minorUnits !== event.amount.minorUnits;
  return orderConflict || amountConflict;
}

export function createReconciliationWorker(
  configInput: unknown,
  dependencies: Dependencies,
) {
  const config = workerConfig.parse(configInput);
  const { ledger, readMappedOrder, now = () => new Date() } = dependencies;

  async function handle(body: string): Promise<Outcome> {
    // This boundary expects messages from the restricted ingestion queue.
    // The envelope's source field does not authenticate arbitrary callers.
    const delivery = parseDelivery(body, config.merchantScope);
    const scope = [delivery.environment, delivery.merchantScope];
    const eventKey = key("event", ...scope, delivery.providerEventId);
    const event = await ledger.observe(eventKey, delivery);

    if (providerFacts(delivery) !== providerFacts(event)) {
      const conflictKey = key("conflict", eventKey, providerFacts(delivery));
      await ledger.recordConflict(conflictKey, delivery);
      return review("EVENT_CONTENT_CHANGED");
    }
    const existingOutcome = await ledger.outcome(eventKey);
    if (existingOutcome) return existingOutcome;

    // The first observation controls processing even if a replay is now READY.
    // Reprocessing retained incomplete evidence requires deliberate recovery.
    if (event.validation === "INCOMPLETE" || !event.captureId) {
      return ledger.recordOutcome(eventKey, review("INCOMPLETE"));
    }

    const captureKey = key("capture", ...scope, event.captureId);
    const previous = await ledger.capture(captureKey);
    const startedAt = now();
    if (
      previous?.state === "IN_PROGRESS" &&
      (previous.claimEvent !== eventKey ||
        (previous.leaseUntil ?? Infinity) > startedAt.getTime())
    ) {
      throw new Error("Capture claim pending");
    }
    if (previous && hasFactConflict(previous, event)) {
      return ledger.recordOutcome(eventKey, review("CAPTURE_FACTS_CONFLICT"));
    }
    if (
      previous?.state === "RECONCILED" &&
      event.captureStatus === "COMPLETED" &&
      previous.result?.state === "RECONCILED"
    ) {
      return ledger.recordOutcome(eventKey, previous.result);
    }
    // A status reversal needs current provider evidence. Keep the original
    // projection and record review until that read boundary is implemented.
    if (
      previous?.state === "RECONCILED" ||
      previous?.state === "REVIEW_REQUIRED" ||
      ((previous?.providerStatus === "DECLINED" ||
        previous?.providerStatus === "COMPLETED") &&
        event.captureStatus !== previous.providerStatus)
    ) {
      return ledger.recordOutcome(
        eventKey,
        review("CAPTURE_STATUS_REQUIRES_VERIFICATION"),
      );
    }

    const claim: Claim = {
      pk: captureKey,
      revision: (previous?.revision ?? 0) + 1,
      firstSeenAt: previous?.firstSeenAt ?? event.receivedAt,
      providerStatus: previous?.providerStatus ?? null,
      paypalOrderId: previous?.paypalOrderId ?? null,
      amount: previous?.amount ?? null,
      ...(previous?.observationKey
        ? { observationKey: previous.observationKey }
        : {}),
      state: "IN_PROGRESS",
      owner: randomUUID(),
      claimEvent: eventKey,
      leaseUntil: startedAt.getTime() + leaseMilliseconds,
    };
    await ledger.claim(previous, claim);

    const observed: Capture = {
      pk: claim.pk,
      revision: claim.revision + 1,
      firstSeenAt: claim.firstSeenAt,
      providerStatus: event.captureStatus,
      paypalOrderId: claim.paypalOrderId ?? event.paypalOrderId,
      amount: claim.amount ?? event.amount,
      observationKey: eventKey,
      state: "OBSERVED",
    };
    if (event.captureStatus === "PENDING") {
      const outcome: Outcome = { state: "OBSERVED" };
      await ledger.finish(claim, observed, outcome);
      return outcome;
    }
    if (event.captureStatus === "DECLINED") {
      const outcome = review("DECLINED_ATTEMPT_LINK_UNAVAILABLE");
      await ledger.finish(claim, observed, outcome);
      return outcome;
    }

    if (event.captureStatus !== "COMPLETED" || !event.paypalOrderId) {
      throw new Error("Invalid completed capture");
    }
    const mappedOrder = await readMappedOrder(event.paypalOrderId);
    const comparedOrder = comparePaid(event, config, mappedOrder);
    if (!comparedOrder) {
      const outcome = review("WOO_PAID_EVIDENCE_UNCONFIRMED");
      await ledger.finish(claim, observed, outcome);
      return outcome;
    }

    const reconciledAt = now().toISOString();
    const paid: Outcome = { state: "RECONCILED", reconciledAt };
    const guard = {
      pk: key(
        "order-success",
        ...scope,
        config.storeScope,
        comparedOrder.orderId,
      ),
      captureKey,
      reconciledAt,
    };
    const reconciled: Capture = {
      ...observed,
      state: "RECONCILED",
      result: paid,
      comparedOrder,
    };
    try {
      await ledger.finish(claim, reconciled, paid, guard);
      return paid;
    } catch (error) {
      const persisted = await ledger.readPaidCommit(claim, guard.pk);
      if (
        persisted.outcome?.state === "RECONCILED" &&
        persisted.capture?.state === "RECONCILED" &&
        persisted.guard?.captureKey === captureKey
      )
        return persisted.outcome;
      if (persisted.outcome?.state === "REVIEW_REQUIRED")
        return persisted.outcome;
      if (!persisted.guard || persisted.guard.captureKey === captureKey)
        throw error;

      const loser: Outcome = {
        state: "REVIEW_REQUIRED",
        reason: "ORDER_ALREADY_RECONCILED_WITH_DISTINCT_CAPTURE",
        winningCapture: persisted.guard.captureKey,
      };
      await ledger.finish(
        claim,
        { ...observed, state: "REVIEW_REQUIRED", result: loser, comparedOrder },
        loser,
      );
      return loser;
    }
  }

  return handle;
}
