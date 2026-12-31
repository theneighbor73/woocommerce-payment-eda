import {
  EventBridgeClient,
  PutEventsCommand,
} from "@aws-sdk/client-eventbridge";
import {
  SecretsManagerClient,
  GetSecretValueCommand,
} from "@aws-sdk/client-secrets-manager";
import { z } from "zod";
import { receiver, ApiEvent } from "./receiver.js";
import { paypalVerifier } from "./paypal.js";
const bus = new EventBridgeClient({
  maxAttempts: 1,
  requestHandler: { connectionTimeout: 1000, requestTimeout: 3000 },
});
const secrets = new SecretsManagerClient({
  maxAttempts: 1,
  requestHandler: { connectionTimeout: 1000, requestTimeout: 3000 },
});
const secretSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  webhookId: z.string().min(1),
  merchantId: z.string().min(1),
  merchantScope: z.string().min(1),
});
let cached: { at: number; value: z.infer<typeof secretSchema> } | undefined;
export async function handler(event: ApiEvent) {
  try {
    if (!cached || Date.now() - cached.at > 300000) {
      const r = await secrets.send(
        new GetSecretValueCommand({ SecretId: process.env.PAYPAL_SECRET_ARN }),
        { abortSignal: AbortSignal.timeout(3500) },
      );
      cached = {
        at: Date.now(),
        value: secretSchema.parse(JSON.parse(r.SecretString ?? "")),
      };
    }
    const config = cached.value;
    return await receiver(
      { ...config, busName: process.env.EVENT_BUS_NAME ?? "" },
      {
        verify: paypalVerifier(config),
        publish: (entry) =>
          bus.send(new PutEventsCommand({ Entries: [entry] }), {
            abortSignal: AbortSignal.timeout(3500),
          }),
        now: () => new Date().toISOString(),
        gate: () => false,
        log: (e) => console.log(JSON.stringify(e)),
      },
    )(event);
  } catch {
    console.log(
      JSON.stringify({
        component: "receiver",
        outcome: "configuration_unavailable",
        statusCode: 503,
      }),
    );
    return { statusCode: 503, body: '{"outcome":"configuration_unavailable"}' };
  }
}
