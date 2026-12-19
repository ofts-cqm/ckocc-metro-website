/** Opt-in isolated provider acceptance. Uses actual handlers and auth, not a deployed Next server. */
import assert from "node:assert/strict";
import { mock } from "node:test";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { Client } from "pg";
import sharp from "sharp";
import { App, Octokit } from "octokit";
import { chromium } from "playwright";
import { put as clientPut } from "@vercel/blob/client";
import { head, del, BlobNotFoundError } from "@vercel/blob";

async function main() {
  assert(process.argv.includes("--live"), "Explicit --live required");
  assert.equal(process.env.GITHUB_OWNER, "ofts-cqm");
  assert.equal(process.env.GITHUB_REPO, "ckocc-metro-map-test");
  assert(!process.env.GITHUB_PERSONAL_ACCESS_TOKEN, "Use the test GitHub App");
  for (const name of [
    "BLOB_READ_WRITE_TOKEN",
    "PUBLISHED_BLOB_READ_WRITE_TOKEN",
    "GITHUB_APP_ID",
    "GITHUB_APP_PRIVATE_KEY",
    "BETTER_AUTH_SECRET",
  ])
    assert(process.env[name], `Missing ${name}`);
  assert.notEqual(
    process.env.BLOB_READ_WRITE_TOKEN,
    process.env.PUBLISHED_BLOB_READ_WRITE_TOKEN,
  );
  const dbUrl = new URL(process.env.DATABASE_URL!);
  assert(["127.0.0.1", "localhost"].includes(dbUrl.hostname));
  assert.equal(dbUrl.port, "5433");
  assert.equal(dbUrl.pathname, "/ckocc_metro_dev");
  const run = Date.now().toString();
  const schema = `attachments_live_${run}`;
  const reportPath = `/tmp/${schema}.json`;
  const report: Record<string, unknown> = {
    schema,
    repository: "ofts-cqm/ckocc-metro-map-test",
    boundary:
      "Real provider calls through HTTP bridge using actual handlers/auth; not hosted Next deployment",
    memoryMeasurement:
      "Harness maxRSS includes fixture generation; use a fresh validator process for deployment sizing.",
    assets: [],
    checks: [],
  };
  const save = () =>
    writeFile(reportPath, JSON.stringify(report, null, 2), { mode: 0o600 });
  const check = async (name: string, data: unknown = true) => {
    (report.checks as unknown[]).push({ name, data });
    await save();
    console.log(name);
  };
  await save();
  const admin = new Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  dbUrl.searchParams.set("options", `-c search_path=${schema}`);
  process.env.DATABASE_URL = dbUrl.toString();
  const github = async () =>
    new App({
      appId: process.env.GITHUB_APP_ID!,
      privateKey: process.env.GITHUB_APP_PRIVATE_KEY!.replace(/\\n/g, "\n"),
      Octokit: Octokit.defaults({
        retry: { enabled: false },
        throttle: { enabled: false },
        request: { timeout: 25000 },
      }),
    }).getInstallationOctokit(
      Number(
        process.env.GITHUB_INSTALLATION_ID ||
          process.env.GITHUB_APP_INSTALLATION_ID,
      ),
    );
  // Node's standalone TS loader needs an ESM SDK adapter; all provider requests remain real.
  mock.module("../src/server/github/client.ts", {
    namedExports: {
      github,
      repositoryConfig: () => ({
        owner: "ofts-cqm",
        repo: "ckocc-metro-map-test",
        branch: "main",
        key: "ofts-cqm/ckocc-metro-map-test",
      }),
    },
  });
  const { query, transaction, getPool } = await import("../src/server/db");
  const handlers = await import("../src/server/attachments/handlers");
  const storage = await import("../src/server/attachments/storage");
  const store = await import("../src/server/attachments/store");
  const { getAuth, withLoginContext } =
    await import("../src/server/auth/config");
  const { hashPassword } = await import("../src/server/auth/password");
  const { requestTemplate, commentTemplate } =
    await import("../src/server/github/templates");
  let cookie = "",
    origin = "";
  let callbackCount = 0;
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const body = Buffer.concat(chunks);
      const headers = new Headers();
      for (const [name, value] of Object.entries(req.headers))
        if (value)
          headers.set(name, Array.isArray(value) ? value.join(", ") : value);
      const request = new Request(`${origin}${req.url}`, {
        method: req.method,
        headers,
        ...(body.length ? { body } : {}),
      });
      let response: Response;
      if (req.url === "/health") response = new Response("ok");
      else if (req.url?.startsWith("/api/auth/"))
        response = await withLoginContext(() => getAuth().handler(request));
      else if (req.url === "/api/attachments/token") {
        const callback = body.toString().includes('"blob.upload-completed"');
        response = await handlers.postToken(request);
        if (callback && response.ok) callbackCount++;
      } else if (req.url === "/api/attachments/reserve")
        response = await handlers.postReserve(request);
      else if (req.url === "/api/attachments/complete")
        response = await handlers.postComplete(request);
      else if (
        /^\/api\/attachments\/\d+$/.test(req.url || "") &&
        req.method === "DELETE"
      )
        response = await handlers.deleteImage(request, {
          params: Promise.resolve({ id: req.url!.split("/").at(-1)! }),
        });
      else response = new Response("Not found", { status: 404 });
      res.writeHead(response.status, Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch {
      res.writeHead(500);
      res.end("Acceptance bridge failure");
    }
  });
  let tunnel: ReturnType<typeof spawn> | undefined;
  let issue: number | undefined;
  let gh: Awaited<ReturnType<typeof github>> | undefined;
  const owner = "ofts-cqm",
    repo = "ckocc-metro-map-test";
  const assets: string[] = [];
  const published: string[] = [];
  let cleaned = false;
  try {
    for (const name of (await readdir("migrations"))
      .filter((name) => name.endsWith(".sql"))
      .sort())
      await query(await readFile(`migrations/${name}`, "utf8"));
    await query(`ALTER SEQUENCE metro_attachments_id_seq RESTART WITH ${run}`);
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    const address = server.address();
    assert(address && typeof address !== "string");
    origin = `http://127.0.0.1:${address.port}`;
    process.env.APP_URL = origin;
    process.env.BETTER_AUTH_URL = origin;
    tunnel = spawn(
      "cloudflared",
      ["tunnel", "--url", origin, "--no-autoupdate"],
      { stdio: ["ignore", "ignore", "pipe"] },
    );
    const tunnelUrl = await new Promise<string>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("Callback tunnel unavailable")),
        45_000,
      );
      tunnel!.stderr!.on("data", (chunk: Buffer) => {
        const match = chunk
          .toString()
          .match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (match) {
          clearTimeout(timer);
          resolve(match[0]);
        }
      });
      tunnel!.on("error", reject);
    });
    process.env.VERCEL_BLOB_CALLBACK_URL = tunnelUrl;
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        if ((await fetch(`${tunnelUrl}/health`)).ok) break;
      } catch {}
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    const user = `attachment-live-${run}`;
    const password = randomBytes(24).toString("base64url");
    const email = `${user}@example.invalid`;
    await query(
      'INSERT INTO "user"(id,name,email,"emailVerified") VALUES($1,$2,$3,true)',
      [user, "Attachment live test", email],
    );
    await query(
      "INSERT INTO metro_profiles(user_id,role,active) VALUES($1,'subscriber',true)",
      [user],
    );
    await query(
      'INSERT INTO "account"(id,"accountId","providerId","userId",password) VALUES($1,$1,\'credential\',$1,$2)',
      [user, await hashPassword(password)],
    );
    const login = await fetch(`${origin}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(login.status, 200, "Real account login");
    cookie = login.headers
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");
    assert(cookie);
    async function post(path: string, body: unknown) {
      const response = await fetch(`${origin}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin, cookie },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      assert(
        response.ok,
        `${path} returned ${response.status} (${data.error?.code || "unknown"})`,
      );
      return data;
    }
    await check("real-subscriber-authentication");
    const screenshot = await readFile(
      "public/gallery/zhuxi-station-upper-1600.webp",
    );
    const fixtures = [
      { name: "minecraft", bytes: screenshot, type: "image/webp" },
    ];
    if (!process.argv.includes("--small")) {
      const svg = Buffer.from(
        '<svg width="8000" height="4000"><rect width="8000" height="4000" fill="white"/><path d="M100 2000H7900" stroke="#1565c0" stroke-width="80"/><text x="200" y="1700" font-size="240">CKOCC: Station A - Central - Station B</text><text x="200" y="2500" font-size="120">Full-resolution station labels, 8000 x 4000</text></svg>',
      );
      const diagram = await sharp(svg).png().toBuffer();
      await writeFile(`/tmp/${schema}-diagram.png`, diagram);
      // Deterministic noisy JPEG exercises real decoding near both default boundaries.
      const noise = Buffer.alloc(8000 * 4000 * 3);
      let seed = 17;
      for (let i = 0; i < noise.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
        noise[i] = seed >>> 24;
      }
      let nearLimit = Buffer.alloc(0);
      for (const quality of [50, 45, 40, 35]) {
        nearLimit = await sharp(noise, {
          raw: { width: 8000, height: 4000, channels: 3 },
        })
          .jpeg({ quality })
          .toBuffer();
        if (nearLimit.length <= 10 * 1048576) break;
      }
      await writeFile(`/tmp/${schema}-near-limit.jpg`, nearLimit);
      assert(
        nearLimit.length <= 10 * 1048576 && nearLimit.length >= 8 * 1048576,
      );
      fixtures.push(
        { name: "labeled-diagram-32mp", bytes: diagram, type: "image/png" },
        {
          name: "near-byte-and-pixel-limits",
          bytes: nearLimit,
          type: "image/jpeg",
        },
      );
    }
    for (const fixture of fixtures) {
      const started = performance.now();
      const reserved = await post("/api/attachments/reserve", {
        draftId: run,
        bytes: fixture.bytes.length,
        contentType: fixture.type,
      });
      assets.push(reserved.id);
      report.assets = assets;
      await save();
      const token = await post("/api/attachments/token", {
        type: "blob.generate-client-token",
        payload: {
          pathname: reserved.pathname,
          clientPayload: JSON.stringify({ id: reserved.id }),
          multipart: false,
        },
      });
      const before = callbackCount;
      const blob = await clientPut(reserved.pathname, fixture.bytes, {
        access: "private",
        token: token.clientToken,
        contentType: fixture.type,
      });
      const unauthenticated = await fetch(blob.url);
      assert(
        [401, 403, 404].includes(unauthenticated.status),
        "Staging bytes must not be public",
      );
      for (let count = 0; count < 45 && callbackCount === before; count++)
        await new Promise((resolve) => setTimeout(resolve, 1000));
      assert(callbackCount > before, "Real signed provider callback received");
      const row = await store.attachmentRecord(reserved.id);
      assert.equal(row.status, "ready");
      await check(`direct-upload-callback-${fixture.name}`, {
        bytes: fixture.bytes.length,
        width: row.width,
        height: row.height,
        milliseconds: Math.round(performance.now() - started),
        privateStatus: unauthenticated.status,
        maxRssKiB: process.resourceUsage().maxRSS,
      });
    }
    if (!process.argv.includes("--publish")) {
      await check("publication-not-requested");
      return;
    }
    gh = await github();
    const op = randomUUID(); // Existing database operation primary key contract.
    await query(
      "INSERT INTO metro_operations(id,kind,scope,idempotency_key,request_digest,actor_id,status,payload) VALUES($1,'request',$2,$2,'live-fixture',$3,'accepted','{}')",
      [op, run, user],
    );
    await transaction((client) =>
      store.admitDiscussionAttachments(
        client,
        op,
        user,
        assets.map((id, i) => ({ id, caption: fixtures[i].name })),
        run,
      ),
    );
    const metadata = await storage.publishDiscussionAttachments({
      id: op,
      actor_id: user,
    });
    assert.equal(metadata.length, fixtures.length);
    for (const image of metadata) {
      published.push(image.id);
      for (const url of [image.imageUrl, image.previewUrl]) {
        const response = await fetch(url);
        assert.equal(response.status, 200);
        assert((await response.arrayBuffer()).byteLength > 0);
      }
    }
    await check("public-originals-and-previews");
    const payload = {
      kind: "general" as const,
      gameName: "Attachment live test",
      locale: "en-US" as const,
      comment: `Disposable attachment acceptance ${run}`,
    };
    const template = requestTemplate(payload, op, metadata);
    report.issueIntent = run;
    await save();
    const created = await gh.rest.issues.create({
      owner,
      repo,
      title: `[attachment acceptance ${run}]`,
      body: template.body,
    });
    issue = created.data.number;
    report.issue = issue;
    await save();
    const comment = commentTemplate(
      {
        gameName: payload.gameName,
        locale: "en-US",
        comment: "Attachment reply acceptance",
      },
      op,
      false,
      created.data.html_url,
      metadata,
    );
    const reply = await gh.rest.issues.createComment({
      owner,
      repo,
      issue_number: issue,
      body: comment,
    });
    report.comment = reply.data.id;
    await save();
    const issueRead = await gh.rest.issues.get({
      owner,
      repo,
      issue_number: issue,
    });
    assert.equal(issueRead.data.body, template.body);
    const replyRead = await gh.rest.issues.getComment({
      owner,
      repo,
      comment_id: reply.data.id,
    });
    assert.equal(replyRead.data.body, comment);
    const html = await gh.rest.markdown.render({
      text: template.body,
      mode: "gfm",
      context: `${owner}/${repo}`,
    });
    assert.match(html.data, /<img /);
    await check("github-issue-reply-body-and-provider-markdown-render", {
      issue,
      comment: reply.data.id,
    });
    const browser = await chromium.launch({ headless: true });
    let githubImageSources: string[] = [];
    try {
      const page = await browser.newPage({
        viewport: { width: 1440, height: 1000 },
      });
      await page.goto(created.data.html_url, { waitUntil: "domcontentloaded" });
      const images = page.locator('img[alt^="Image "]');
      await images.first().waitFor({ timeout: 30_000 });
      assert.equal(
        await images.count(),
        fixtures.length * 2,
        "Every image appears in both issue and reply",
      );
      for (const image of await images.all()) {
        await image.scrollIntoViewIfNeeded();
        await image.evaluate(async (node) => {
          const img = node as HTMLImageElement;
          if (!img.complete)
            await new Promise<void>((resolve, reject) => {
              img.onload = () => resolve();
              img.onerror = () => reject(new Error("GitHub image load failed"));
            });
          if (!img.naturalWidth)
            throw new Error("GitHub rendered image unavailable");
        });
      }
      githubImageSources = await images.evaluateAll((nodes) =>
        nodes.map((node) => (node as HTMLImageElement).src),
      );
      await page.screenshot({
        path: `/tmp/${schema}-github.png`,
        fullPage: true,
      });
      await check("github-browser-issue-reply-images", {
        imageCount: await images.count(),
        screenshot: `/tmp/${schema}-github.png`,
      });
    } finally {
      await browser.close();
    }
    await query("UPDATE metro_profiles SET role='admin' WHERE user_id=$1", [
      user,
    ]);
    // This isolated test holds no issued token outside this process. Expire its DB guard to exercise deletion now.
    await query(
      "UPDATE metro_attachments SET upload_until=now()-interval '1 second' WHERE owner_id=$1",
      [user],
    );
    const deletionStart = performance.now();
    for (const image of metadata) {
      const response = await fetch(`${origin}/api/attachments/${image.id}`, {
        method: "DELETE",
        headers: { origin, cookie },
      });
      assert.equal(response.status, 200);
      assert(
        ["removed", "deleted"].includes(
          (await store.attachmentRecord(image.id)).status,
        ),
      );
    }
    let cached = true,
      poll = 0;
    for (; poll < 18; poll++) {
      await storage.cleanupAttachments();
      const responses = await Promise.all(
        metadata
          .flatMap((image) => [image.imageUrl, image.previewUrl])
          .map((url) => fetch(url)),
      );
      cached = responses.some((response) => response.status === 200);
      const rows = await Promise.all(
        metadata.map((image) => store.attachmentRecord(image.id)),
      );
      if (!cached && rows.every((row) => row.status === "deleted")) break;
      await new Promise((resolve) => setTimeout(resolve, 10_000));
    }
    await check("moderation-and-cache", {
      allControlledObjectsUnavailable: !cached,
      elapsedMs: Math.round(performance.now() - deletionStart),
      pollingSeconds: 10,
    });
    assert(
      !cached,
      "Deleted image cache remained available after three minutes",
    );
    const githubCacheStatuses = await Promise.all(
      githubImageSources.map(async (url) => (await fetch(url)).status),
    );
    await check("github-proxy-cache-after-controlled-deletion", {
      statuses: githubCacheStatuses,
    });
    assert(
      githubCacheStatuses.every((status) => status === 404),
      "Moderated images must be unavailable from GitHub Camo",
    );
    for (const image of metadata)
      assert.equal((await store.attachmentRecord(image.id)).status, "deleted");
    assert.equal((await store.getOperationAttachments(op)).length, 0);
    assert.equal(
      (await gh.rest.issues.get({ owner, repo, issue_number: issue })).data
        .body,
      template.body,
      "Moderation preserves unrelated GitHub body",
    );
  } finally {
    // Only paths allocated by this isolated run are touched. Preserve schema if cleanup is inconclusive.
    try {
      if (issue && gh)
        await gh.rest.issues.update({
          owner,
          repo,
          issue_number: issue,
          state: "closed",
        });
      for (const id of assets) {
        const paths = [
          `attachments/published/${id}/image`,
          `attachments/published/${id}/preview.webp`,
        ];
        await del(paths, {
          token: process.env.PUBLISHED_BLOB_READ_WRITE_TOKEN,
        });
        await del(`attachments/staging/${id}/image`, {
          token: process.env.BLOB_READ_WRITE_TOKEN,
        });
        for (const [path, token] of [
          ...paths.map(
            (path) =>
              [path, process.env.PUBLISHED_BLOB_READ_WRITE_TOKEN] as const,
          ),
          [
            `attachments/staging/${id}/image`,
            process.env.BLOB_READ_WRITE_TOKEN,
          ] as const,
        ]) {
          try {
            await head(path, { token });
            throw new Error("Cleanup not confirmed");
          } catch (error) {
            if (!(error instanceof BlobNotFoundError)) throw error;
          }
        }
      }
      cleaned = true;
    } catch {
      report.cleanup =
        "unconfirmed; inspect retained schema and asset IDs before retrying";
    }
    tunnel?.kill();
    server.close();
    server.closeAllConnections();
    await getPool().end();
    if (cleaned) {
      await admin.query(`DROP SCHEMA ${schema} CASCADE`);
      report.cleanup =
        "owned blob objects confirmed absent; isolated schema dropped; test issue closed";
    }
    await admin.end();
    await save();
    console.log(`Evidence: ${reportPath}`);
    assert(
      cleaned,
      "Owned provider object cleanup was not confirmed; keep the isolated schema for reconciliation",
    );
  }
}
main().then(
  () => process.exit(0),
  (error) => {
    let diagnostic = String(error?.stack || error);
    for (const key of [
      "BLOB_READ_WRITE_TOKEN",
      "PUBLISHED_BLOB_READ_WRITE_TOKEN",
      "GITHUB_APP_PRIVATE_KEY",
      "BETTER_AUTH_SECRET",
      "DATABASE_URL",
    ]) {
      const value = process.env[key];
      if (value) diagnostic = diagnostic.replaceAll(value, `[${key}]`);
    }
    diagnostic = diagnostic.replace(/https?:\/\/\S+/g, "[URL]");
    console.error("Live attachment acceptance failed", {
      name: error?.name,
      code: error?.code,
      diagnostic,
    });
    process.exit(1);
  },
);
