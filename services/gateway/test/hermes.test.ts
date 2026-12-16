import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";

test("Hermes retries reuse a run without merging separate turns", async (t) => {
  const admitted = new Map<string, { id: number; body: string }>();
  let dropReply = true;
  const server = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const key = String(req.headers["idempotency-key"]);
    const previous = admitted.get(key);
    if (previous && body !== previous.body) {
      res.writeHead(409).end();
      return;
    }
    const run = previous ?? { id: admitted.size + 1, body };
    admitted.set(key, run);
    if (dropReply) {
      dropReply = false;
      res.destroy();
      return;
    }
    res.writeHead(202, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ run_id: String(run.id), status: "queued" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const address = server.address();
  assert(address && typeof address === "object");
  const oldUrl = process.env.HERMES_URL;
  process.env.HERMES_URL = `http://127.0.0.1:${address.port}`;
  t.after(() => {
    if (oldUrl === undefined) delete process.env.HERMES_URL;
    else process.env.HERMES_URL = oldUrl;
  });
  const { startHermesRun } = await import("../src/hermes.js");

  await assert.rejects(startHermesRun("Repeat", "session", "turn-1"));
  const runs = await Promise.all([
    startHermesRun("Repeat", "session", "turn-1"),
    startHermesRun("Repeat", "session", "turn-1"),
  ]);
  assert.deepEqual(runs.map((run) => run.run_id), ["1", "1"]);
  await assert.rejects(startHermesRun("Changed", "session", "turn-1"), /409/);
  assert.equal((await startHermesRun("Repeat", "session", "turn-2")).run_id, "2");
  assert.equal((await startHermesRun("Repeat", "other", "turn-1")).run_id, "3");
  assert.equal(admitted.size, 3);
});
