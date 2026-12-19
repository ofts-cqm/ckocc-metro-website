import assert from "node:assert/strict";
import { before, mock, test } from "node:test";
let rendered =
  '<img src="https://camo.githubusercontent.com/one" data-canonical-src="https://blob/image"><img src="https://camo.githubusercontent.com/two">';
let text = "";
mock.module("../src/server/github/client.ts", {
  namedExports: {
    repositoryConfig: () => ({ key: "test/map" }),
    github: async () => ({
      rest: {
        markdown: {
          render: async (input: { text: string }) => {
            text = input.text;
            return { data: rendered };
          },
        },
      },
    }),
  },
});
let discover: typeof import("../src/server/attachments/camo").discoverCamoUrls;
let unavailable: typeof import("../src/server/attachments/camo").originsUnavailable;
let purge: typeof import("../src/server/attachments/camo").purgeCamoUrls;
before(async () => {
  const module = await import("../src/server/attachments/camo");
  discover = module.discoverCamoUrls;
  unavailable = module.originsUnavailable;
  purge = module.purgeCamoUrls;
});
test("proxy discovery renders controlled images only and rejects unexpected hosts or missing proxies", async () => {
  assert.equal(
    (await discover(["https://blob/image", "https://blob/preview"])).length,
    2,
  );
  assert.equal(
    text,
    "![attachment](<https://blob/image>)\n![attachment](<https://blob/preview>)",
  );
  rendered = '<img src="https://other.example/image">';
  await assert.rejects(discover(["https://blob/image"]));
  rendered = "";
  await assert.rejects(discover(["https://blob/image"]));
});
test("CDN absence requires exact404; origin200 or outages must delay purge", async () => {
  for (const code of [200, 403, 500]) {
    const fn = mock.method(
      globalThis,
      "fetch",
      async () => new Response(null, { status: code }),
    );
    assert.equal(await unavailable(["https://blob/image"]), false);
    fn.mock.restore();
  }
  const fn = mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 404 }),
  );
  assert.equal(
    await unavailable(["https://blob/image", "https://blob/preview"]),
    true,
  );
  fn.mock.restore();
});
test("purge checks uncertain previous outcome first, retries only serving proxies, and verifies absence", async () => {
  const methods: string[] = [];
  const responses = [404, 200, 200, 404];
  const fn = mock.method(
    globalThis,
    "fetch",
    async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || "GET");
      return new Response(null, { status: responses.shift()! });
    },
  );
  assert.equal(
    await purge(["https://camo/previous", "https://camo/pending"]),
    true,
  );
  assert.deepEqual(methods, ["GET", "GET", "PURGE", "GET"]);
  fn.mock.restore();
});
test("uncertain purge failure reconciles404 without replay and provider outages stay pending", async () => {
  const methods: string[] = [];
  const fn = mock.method(
    globalThis,
    "fetch",
    async (_url: string | URL | Request, init?: RequestInit) => {
      methods.push(init?.method || "GET");
      if (init?.method === "PURGE") throw new Error("response lost");
      return new Response(null, { status: methods.length === 1 ? 200 : 404 });
    },
  );
  await assert.rejects(purge(["https://camo/pending"]), /response lost/);
  assert.equal(await purge(["https://camo/pending"]), true);
  assert.deepEqual(methods, ["GET", "PURGE", "GET"]);
  fn.mock.restore();
  const outage = mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 503 }),
  );
  assert.equal(await purge(["https://camo/pending"]), false);
  outage.mock.restore();
});
test("a successful PURGE response alone does not complete cleanup", async () => {
  const fn = mock.method(
    globalThis,
    "fetch",
    async () => new Response(null, { status: 200 }),
  );
  assert.equal(await purge(["https://camo/still-serving"]), false);
  assert.equal(fn.mock.callCount(), 3);
  fn.mock.restore();
});
