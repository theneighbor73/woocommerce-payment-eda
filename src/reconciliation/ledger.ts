import type { Detail } from "../contracts";
import type { z } from "zod";
import type { wooPaidEvidence } from "./contracts";

export type ReviewReason =
  | "INCOMPLETE"
  | "EVENT_CONTENT_CHANGED"
  | "CAPTURE_FACTS_CONFLICT"
  | "CAPTURE_STATUS_REQUIRES_VERIFICATION"
  | "DECLINED_ATTEMPT_LINK_UNAVAILABLE"
  | "WOO_PAID_EVIDENCE_UNCONFIRMED"
  | "ORDER_ALREADY_RECONCILED_WITH_DISTINCT_CAPTURE";

export type Outcome =
  | { state: "OBSERVED" }
  | { state: "REVIEW_REQUIRED"; reason: ReviewReason; winningCapture?: string }
  | { state: "RECONCILED"; reconciledAt: string };

export type Capture = {
  pk: string;
  revision: number;
  firstSeenAt: string;
  state: "OBSERVED" | "IN_PROGRESS" | "RECONCILED" | "REVIEW_REQUIRED";
  providerStatus: Detail["captureStatus"];
  paypalOrderId: Detail["paypalOrderId"];
  amount: Detail["amount"];
  observationKey?: string;
  owner?: string;
  leaseUntil?: number;
  claimEvent?: string;
  result?: Outcome;
  comparedOrder?: z.infer<typeof wooPaidEvidence>;
};

export type Claim = Capture & {
  state: "IN_PROGRESS";
  owner: string;
  leaseUntil: number;
  claimEvent: string;
};

export type Guard = { pk: string; captureKey: string; reconciledAt: string };

export interface Ledger {
  observe(pk: string, detail: Detail): Promise<Detail>;
  recordConflict(pk: string, detail: Detail): Promise<void>;
  outcome(eventKey: string): Promise<Outcome | undefined>;
  recordOutcome(eventKey: string, outcome: Outcome): Promise<Outcome>;
  capture(pk: string): Promise<Capture | undefined>;
  claim(previous: Capture | undefined, claim: Claim): Promise<void>;
  finish(
    claim: Claim,
    capture: Capture,
    outcome: Outcome,
    guard?: Guard,
  ): Promise<void>;
  readPaidCommit(
    claim: Claim,
    guardKey: string,
  ): Promise<{
    capture?: Capture;
    guard?: Guard;
    outcome?: Outcome;
  }>;
}
