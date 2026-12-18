import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";

// The deploy build loads @astrojs/cloudflare, which loads wrangler and its undici. From undici 8 on,
// that registers an Agent class under the shared global-dispatcher symbol. Sentry's source map
// uploader builds its chunk-upload dispatcher from that class and passes it to Node's built-in
// fetch; Node 22's fetch rejects an undici 8 dispatcher, so the deploy fails at upload while every
// PR check stays green (only the deploy job has the Sentry token). See issue #236.
//
// Runs in a child process so the registered dispatcher doesn't leak into the test worker.
const PROBE = `
import http from "node:http";
await import("@astrojs/cloudflare");
const Dispatcher = globalThis[Symbol.for("undici.globalDispatcher.2")]?.constructor;
if (typeof Dispatcher !== "function") {
  console.log("no-dispatcher");
  process.exit(0);
}
const server = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => res.end("ok"));
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const body = new FormData();
body.append("file", new Blob([new Uint8Array(1024)]), "chunk");
try {
  const res = await fetch("http://127.0.0.1:" + server.address().port + "/", {
    method: "POST",
    body,
    dispatcher: new Dispatcher({ allowH2: false }),
  });
  console.log(res.ok ? "upload-ok" : "upload-status-" + res.status);
} catch (error) {
  console.log("upload-failed: " + (error.cause?.message ?? error.message));
} finally {
  server.close();
}
`;

describe("Sentry source map upload in the deploy build", () => {
  it("can POST through the undici dispatcher that the Cloudflare adapter registers", () => {
    const result = spawnSync(process.execPath, ["--input-type=module", "-e", PROBE], {
      cwd: process.cwd(),
      encoding: "utf8",
      timeout: 60_000,
    });

    expect(result.stderr).toBe("");
    expect(result.stdout.trim()).toMatch(/^(no-dispatcher|upload-ok)$/);
  }, 90_000);
});
