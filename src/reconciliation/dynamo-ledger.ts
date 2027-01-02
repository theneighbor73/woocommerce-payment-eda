import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  TransactGetCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { detailSchema, type Detail } from "../contracts";
import { key } from "./contracts";
import type { Capture, Claim, Guard, Ledger, Outcome } from "./ledger";

type Item = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

const outcomeKey = (eventKey: string) => key("outcome", eventKey);
const absent = "attribute_not_exists(pk)";

export function createDynamoLedger(
  client: DynamoDBDocumentClient,
  tableName: string,
): Ledger {
  async function get(pk: string) {
    const response = await client.send(
      new GetCommand({
        TableName: tableName,
        Key: { pk },
        ConsistentRead: true,
      }),
    );
    return response.Item;
  }

  function insert(item: Record<string, unknown>): NonNullable<Item["Put"]> {
    return { TableName: tableName, Item: item, ConditionExpression: absent };
  }

  async function insertOnce(item: Record<string, unknown>): Promise<boolean> {
    try {
      await client.send(new PutCommand(insert(item)));
      return true;
    } catch (error) {
      if (
        error instanceof Error &&
        error.name === "ConditionalCheckFailedException"
      )
        return false;
      throw error;
    }
  }

  return {
    async observe(pk, detail) {
      if (await insertOnce({ pk, detail })) return detail;
      return detailSchema.parse((await get(pk))?.detail);
    },

    async recordConflict(pk, detail) {
      await insertOnce({ pk, detail, reason: "EVENT_CONTENT_CHANGED" });
    },

    async outcome(eventKey) {
      return (await get(outcomeKey(eventKey)))?.outcome as Outcome | undefined;
    },

    async recordOutcome(eventKey, outcome) {
      const pk = outcomeKey(eventKey);
      if (await insertOnce({ pk, eventKey, outcome })) return outcome;
      const existing = (await get(pk))?.outcome as Outcome | undefined;
      if (!existing) throw new Error("Missing event outcome");
      return existing;
    },

    async capture(pk) {
      return (await get(pk)) as Capture | undefined;
    },

    async claim(previous, claim) {
      const put = insert(claim);
      if (previous) {
        put.ConditionExpression = "revision = :revision AND #state = :state";
        put.ExpressionAttributeNames = { "#state": "state" };
        put.ExpressionAttributeValues = {
          ":revision": previous.revision,
          ":state": previous.state,
        };
        if (previous.state === "IN_PROGRESS") {
          put.ConditionExpression +=
            " AND #owner = :owner AND claimEvent = :event";
          put.ExpressionAttributeNames["#owner"] = "owner";
          put.ExpressionAttributeValues[":owner"] = previous.owner;
          put.ExpressionAttributeValues[":event"] = claim.claimEvent;
        }
      }

      await client.send(
        new TransactWriteCommand({
          TransactItems: [
            { Put: put },
            {
              ConditionCheck: {
                TableName: tableName,
                Key: { pk: outcomeKey(claim.claimEvent) },
                ConditionExpression: absent,
              },
            },
          ],
        }),
      );
    },

    async finish(claim, capture, outcome, guard) {
      const paid = outcome.state === "RECONCILED";
      if (
        paid !== (capture.state === "RECONCILED") ||
        (paid &&
          (!guard ||
            guard.captureKey !== claim.pk ||
            guard.reconciledAt !== outcome.reconciledAt)) ||
        (!paid && guard) ||
        capture.pk !== claim.pk ||
        capture.revision !== claim.revision + 1
      ) {
        throw new Error("Invalid capture transition");
      }
      // DynamoDB applies the fence to the replacement itself. There is
      // only one transaction action targeting the capture item.
      const items: Item[] = [
        {
          Put: {
            TableName: tableName,
            Item: capture,
            ConditionExpression:
              "revision = :revision AND #owner = :owner AND #state = :inProgress",
            ExpressionAttributeNames: { "#owner": "owner", "#state": "state" },
            ExpressionAttributeValues: {
              ":revision": claim.revision,
              ":owner": claim.owner,
              ":inProgress": "IN_PROGRESS",
            },
          },
        },
        {
          Put: insert({
            pk: outcomeKey(claim.claimEvent),
            eventKey: claim.claimEvent,
            outcome,
          }),
        },
      ];
      if (guard) items.push({ Put: insert(guard) });
      await client.send(new TransactWriteCommand({ TransactItems: items }));
    },

    async readPaidCommit(claim, guardKey) {
      const response = await client.send(
        new TransactGetCommand({
          TransactItems: [claim.pk, guardKey, outcomeKey(claim.claimEvent)].map(
            (pk) => ({
              Get: { TableName: tableName, Key: { pk } },
            }),
          ),
        }),
      );
      const [capture, guard, disposition] = response.Responses ?? [];
      return {
        capture: capture?.Item as Capture | undefined,
        guard: guard?.Item as Guard | undefined,
        outcome: disposition?.Item?.outcome as Outcome | undefined,
      };
    },
  };
}
