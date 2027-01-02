import assert from "node:assert/strict";
import { template } from "../test/harness.js";
const t = template(),
  r = t.Resources;
assert.equal(r.Receiver.Properties.Runtime, "nodejs24.x");
assert.equal(r.ReceiverLogs.Properties.RetentionInDays, 7);
assert.equal(t.Parameters.ReserveFunctionConcurrency.Default, "true");
assert.deepEqual(r.Receiver.Properties.ReservedConcurrentExecutions, [
  "ReserveFunctionConcurrency",
  2,
  "AWS::NoValue",
]);
assert.notEqual(
  r.CaptureRule.Properties.Targets[0].Arn,
  r.CaptureRule.Properties.Targets[0].DeadLetterConfig.Arn,
);
assert.equal(r.CaptureRule.Properties.EventPattern.detail.schemaVersion[0], 1);
assert.equal(r.CaptureRule.Properties.EventPattern["detail-type"].length, 3);
assert.equal(
  r.QueuePolicy.Properties.PolicyDocument.Statement[0].Condition.ArnEquals[
    "aws:SourceArn"
  ],
  "CaptureRule.Arn",
);
const queueStatements = r.QueuePolicy.Properties.PolicyDocument.Statement;
assert.equal(queueStatements.length, 4);
assert.ok(
  queueStatements.every(
    (statement: { Resource: unknown }) =>
      typeof statement.Resource === "string",
  ),
);
assert.equal(
  r.Receiver.Properties.Policies[0].Statement[0].Resource,
  "Bus.Arn",
);
console.log(
  "Local template assertions passed; SAM lint and deployment acceptance are separate checks.",
);
