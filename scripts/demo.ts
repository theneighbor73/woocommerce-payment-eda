import { api, fixture, harness } from "../test/harness.js";
async function main() {
  const h = await harness();
  try {
    console.log(
      "LOCAL MOCK DEMO: fictional provider requests, mock verification and bus; no cloud calls.",
    );
    for (const kind of ["PENDING", "DECLINED", "COMPLETED"]) {
      const request = api(fixture(kind));
      console.log(
        JSON.stringify({
          request: {
            method: "POST",
            path: "/webhooks/paypal",
            body: JSON.parse(request.body!),
          },
        }),
      );
      console.log(JSON.stringify({ response: await h.run(request) }));
    }
    console.log(
      JSON.stringify(
        { mockPublications: h.publications.length, mockQueueReceipts: h.queue },
        null,
        2,
      ),
    );
    h.control.busFailure = true;
    console.log(JSON.stringify({ injectedBusFailure: await h.run(api()) }));
    h.control.verification = "FAILURE";
    console.log(JSON.stringify({ invalidSignature: await h.run(api()) }));
    console.log(JSON.stringify({ structuredLogs: h.logs }, null, 2));
  } finally {
    await h.close();
  }
}
main().catch(() => {
  console.error("Demo failed");
  process.exitCode = 1;
});
