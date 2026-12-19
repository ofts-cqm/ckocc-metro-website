/** Local PostgreSQL fault acceptance; Blob calls are simulated, not provider evidence.
 * Run: node --env-file-if-exists=.env.local --experimental-test-module-mocks --conditions=react-server --import tsx scripts/test-attachment-recovery.ts
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mock } from "node:test";
import { Pool, type PoolClient } from "pg";
import sharp from "sharp";

const connectionString =
  process.env.ATTACHMENT_TEST_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString)
  throw new Error("A local test PostgreSQL connection is required.");
const database = new URL(connectionString);
if (!["localhost", "127.0.0.1", "[::1]"].includes(database.hostname))
  throw new Error("Fault acceptance only permits a local database.");
const schema = `attachment_recovery_${process.pid}_${Date.now()}`;
const admin = new Pool({ connectionString });
const pool = new Pool({
  connectionString,
  options: `-c search_path=${schema}`,
  max: 5,
});
const objects = new Map<string, Buffer>();
const puts: string[] = [];
let originServing = false;
let proxyServing = false;
let purgeLost = false;
let discovers = 0;
let purges = 0;
mock.module("../src/server/github/client.ts", {
  namedExports: {
    repositoryConfig: () => ({ key: "test/map" }),
    github: async () => ({
      rest: {
        markdown: {
          render: async ({ text }: { text: string }) => {
            discovers++;
            return {
              data: text
                .split("\n")
                .map(
                  (_, i) =>
                    `<img src="https://camo.githubusercontent.com/test-${i}">`,
                )
                .join(""),
            };
          },
        },
      },
    }),
  },
});
mock.method(
  globalThis,
  "fetch",
  async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).startsWith("https://attachment.invalid/"))
      return new Response(null, { status: originServing ? 200 : 404 });
    if (init?.method === "PURGE") {
      purges++;
      proxyServing = false;
      if (purgeLost) {
        purgeLost = false;
        throw new Error("Injected lost purge response");
      }
      return new Response(null, { status: 200 });
    }
    return new Response(null, { status: proxyServing ? 200 : 404 });
  },
);
let readFailure = false;
let headFailure = false;
let putFailure: "none" | "before" | "after" = "none";
let failureTarget = "";
let failCheckpoint = false;
let pausePut: (() => Promise<void>) | undefined;
class MissingBlob extends Error {}
const query = (sql: string, params: unknown[] = []) => pool.query(sql, params);
mock.module("../src/server/db/index.ts", {
  namedExports: {
    query,
    transaction: async (fn: (client: PoolClient) => Promise<unknown>) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client);
        if (failCheckpoint) {
          failCheckpoint = false;
          throw new Error("Injected checkpoint rollback");
        }
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      } finally {
        client.release();
      }
    },
  },
});
mock.module("../src/server/auth/authorize.ts", {
  namedExports: {
    getActiveUser: async (id: string) => {
      const result = await query(
        "SELECT * FROM metro_profiles WHERE user_id=$1 AND active",
        [id],
      );
      if (!result.rowCount) throw new Error("Inactive account");
      return { id };
    },
    requireUser: async () => ({ id: "author" }),
  },
});
mock.module("../src/server/security/index.ts", {
  namedExports: { enforceSameOrigin: () => {} },
});
mock.module("@vercel/blob", {
  namedExports: {
    BlobNotFoundError: MissingBlob,
    get: async (path: string) => {
      if (readFailure) throw new Error("Injected staging read failure");
      const bytes = objects.get(path);
      if (!bytes) return null;
      return {
        statusCode: 200,
        stream: new ReadableStream({
          start(c) {
            c.enqueue(bytes);
            c.close();
          },
        }),
      };
    },
    head: async (path: string) => {
      if (headFailure) throw new Error("Injected head timeout");
      const data = objects.get(path);
      if (!data) throw new MissingBlob();
      return { url: `https://attachment.invalid/${path}`, size: data.length };
    },
    put: async (path: string, data: Buffer) => {
      puts.push(path);
      const id = path.split("/")[2];
      const row = (
        await query("SELECT * FROM metro_attachments WHERE id=$1", [id])
      ).rows[0];
      assert.equal(
        row[
          path.endsWith("image") ? "image_write_intent" : "preview_write_intent"
        ],
        true,
        "write intent is visible from an independent connection before the provider write",
      );
      assert.equal(row.publication_unknown, true);
      if (pausePut) await pausePut();
      if (putFailure === "before" && path.endsWith(failureTarget)) {
        putFailure = "none";
        throw new Error("Injected uncertain put");
      }
      objects.set(path, data);
      if (putFailure === "after" && path.endsWith(failureTarget)) {
        putFailure = "none";
        throw new Error("Injected lost response");
      }
      return { url: `https://attachment.invalid/${path}` };
    },
    del: async (paths: string | string[]) => {
      for (const path of [paths].flat()) objects.delete(path);
    },
  },
});
process.env.BLOB_READ_WRITE_TOKEN = "local-fake-private";
process.env.PUBLISHED_BLOB_READ_WRITE_TOKEN = "local-fake-public";
async function main() {
  const {
    publishDiscussionAttachments,
    removeAttachment,
    deleteRemovedAttachment,
  } = await import("../src/server/attachments/storage");
  const { attachmentRecord } = await import("../src/server/attachments/store");
  const bytes = await sharp({
    create: { width: 12, height: 12, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const op = { id: "11111111-1111-4111-8111-111111111111", actor_id: "author" };
  const policy = { maxImages: 5, maxBytes: 10485760, maxPixels: 32000000 };
  async function fixture() {
    await query("DELETE FROM metro_attachments");
    objects.clear();
    originServing = false;
    proxyServing = false;
    purgeLost = false;
    discovers = 0;
    purges = 0;
    puts.length = 0;
    readFailure = false;
    headFailure = false;
    putFailure = "none";
    failureTarget = "";
    failCheckpoint = false;
    pausePut = undefined;
    const r = await query(
      `INSERT INTO metro_attachments(owner_id,draft_id,operation_id,status,pathname,content_type,reserved_bytes,charged_bytes,daily_bytes,size,width,height,policy)
    VALUES('author','draft',$1,'ready','staging/image','image/png',10000,10000,$2,$2,12,12,$3) RETURNING id`,
      [op.id, bytes.length, JSON.stringify(policy)],
    );
    objects.set("staging/image", bytes);
    return r.rows[0].id as string;
  }
  const reports: string[] = [];
  async function check(name: string, fn: () => Promise<void>) {
    await fn();
    reports.push(name);
    console.log(`PASS ${name}`);
  }
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await query(`CREATE TABLE "user"(id text PRIMARY KEY); CREATE TABLE metro_profiles(user_id text PRIMARY KEY,active boolean NOT NULL);
    CREATE TABLE metro_operations(id uuid PRIMARY KEY); INSERT INTO "user" VALUES('author'); INSERT INTO metro_profiles VALUES('author',true);`);
    await query("INSERT INTO metro_operations VALUES($1)", [op.id]);
    for (const name of [
      "008_discussion_attachments.sql",
      "009_attachment_publication_checkpoints.sql",
      "010_attachment_camo_cleanup.sql",
    ])
      await query(await readFile(`migrations/${name}`, "utf8"));
    await check(
      "read/decode failures create no uncertain object write",
      async () => {
        const id = await fixture();
        readFailure = true;
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal((await attachmentRecord(id)).publication_unknown, false);
        readFailure = false;
        objects.set("staging/image", Buffer.from("bad"));
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal((await attachmentRecord(id)).image_write_intent, false);
        objects.set("staging/image", bytes);
        await publishDiscussionAttachments(op);
        assert.equal(puts.length, 2);
      },
    );
    await check(
      "lost original response reconciles then publishes never-attempted preview",
      async () => {
        const id = await fixture();
        putFailure = "after";
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal((await attachmentRecord(id)).preview_write_intent, false);
        const output = await publishDiscussionAttachments(op);
        assert.equal(output.length, 1);
        assert.equal(puts.length, 2);
        assert.equal((await attachmentRecord(id)).publication_unknown, false);
      },
    );
    await check(
      "lost preview response recovers without rewriting the original",
      async () => {
        const id = await fixture();
        failureTarget = "preview.webp";
        putFailure = "after";
        await assert.rejects(publishDiscussionAttachments(op));
        assert.ok((await attachmentRecord(id)).image_url);
        assert.equal((await attachmentRecord(id)).preview_url, null);
        await publishDiscussionAttachments(op);
        assert.equal(puts.length, 2);
      },
    );
    await check(
      "absent or inconclusive head never repeats an uncertain put",
      async () => {
        const id = await fixture();
        putFailure = "before";
        await assert.rejects(publishDiscussionAttachments(op));
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal(puts.length, 1);
        headFailure = true;
        await assert.rejects(publishDiscussionAttachments(op));
        headFailure = false;
        assert.equal(puts.length, 1);
        assert.equal((await attachmentRecord(id)).publication_unknown, true);
        await removeAttachment(id);
        assert.equal((await attachmentRecord(id)).status, "removed");
        assert.equal(Number((await attachmentRecord(id)).charged_bytes), 10000);
      },
    );
    await check(
      "process exit after durable intent remains uncertain without replay",
      async () => {
        const id = await fixture();
        await query(
          "UPDATE metro_attachments SET status='publishing',publication_intent=true,image_write_intent=true,publication_unknown=true WHERE id=$1",
          [id],
        );
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal(puts.length, 0);
      },
    );
    await check(
      "provider success followed by database rollback recovers from durable intent",
      async () => {
        const id = await fixture();
        failCheckpoint = true;
        await assert.rejects(publishDiscussionAttachments(op));
        assert.equal((await attachmentRecord(id)).image_url, null);
        assert.equal((await attachmentRecord(id)).image_write_intent, true);
        await publishDiscussionAttachments(op);
        assert.equal(puts.length, 2);
      },
    );
    await check(
      "removed completed metadata is stable and retries do not resurrect objects",
      async () => {
        const id = await fixture();
        const original = await publishDiscussionAttachments(op);
        await removeAttachment(id);
        assert.equal((await attachmentRecord(id)).status, "deleted");
        assert.deepEqual(await publishDiscussionAttachments(op), original);
        assert.equal(puts.length, 2);
        assert.equal(objects.size, 0);
      },
    );
    await check(
      "removal racing an original put serializes and prevents preview publication",
      async () => {
        const id = await fixture();
        let resume!: () => void, entered!: () => void;
        const gate = new Promise<void>((r) => {
          resume = r;
        });
        const started = new Promise<void>((r) => {
          entered = r;
        });
        pausePut = async () => {
          entered();
          await gate;
        };
        const publication = publishDiscussionAttachments(op);
        await started;
        const removal = removeAttachment(id);
        await new Promise((r) => setTimeout(r, 40));
        resume();
        await Promise.all([publication, removal]);
        pausePut = undefined;
        assert.equal((await attachmentRecord(id)).status, "deleted");
        assert.equal(objects.size, 0);
        assert.equal(puts.length, 1);
        await publishDiscussionAttachments(op);
        assert.equal(puts.length, 1);
      },
    );
    await check("admitted policy survives lowered configuration", async () => {
      await fixture();
      process.env.ATTACHMENTS_MAX_IMAGE_PIXELS = "1";
      try {
        await publishDiscussionAttachments(op);
        assert.equal(puts.length, 2);
      } finally {
        delete process.env.ATTACHMENTS_MAX_IMAGE_PIXELS;
      }
    });
    await check(
      "live upload token retains removed objects and storage charge until expiry",
      async () => {
        const id = await fixture();
        await query(
          "UPDATE metro_attachments SET upload_until=now()+interval '1 minute' WHERE id=$1",
          [id],
        );
        await removeAttachment(id);
        assert.equal(objects.size, 1);
        assert.equal((await attachmentRecord(id)).status, "removed");
        await query(
          "UPDATE metro_attachments SET upload_until=now()-interval '1 second' WHERE id=$1",
          [id],
        );
        assert.equal(await deleteRemovedAttachment(id), true);
        assert.equal((await attachmentRecord(id)).charged_bytes, "0");
      },
    );
    await check(
      "moderation waits for CDN, checkpoints proxies, reconciles unknown purge, and retains accounting",
      async () => {
        const id = await fixture();
        const metadata = await publishDiscussionAttachments(op);
        originServing = true;
        proxyServing = true;
        assert.equal(await removeAttachment(id), false);
        assert.equal(discovers, 0);
        assert.equal(purges, 0);
        assert.equal((await attachmentRecord(id)).status, "removed");
        assert.ok(Number((await attachmentRecord(id)).charged_bytes) > 0);
        originServing = false;
        purgeLost = true;
        await assert.rejects(deleteRemovedAttachment(id), /lost purge/);
        assert.equal(discovers, 1);
        assert.equal(purges, 1);
        assert.equal((await attachmentRecord(id)).status, "removed");
        assert.ok(
          (
            await query(
              "SELECT github_camo_urls FROM metro_attachments WHERE id=$1",
              [id],
            )
          ).rows[0].github_camo_urls.length,
        );
        assert.equal(await deleteRemovedAttachment(id), true);
        assert.equal(discovers, 1);
        assert.equal(purges, 1);
        assert.equal((await attachmentRecord(id)).charged_bytes, "0");
        assert.deepEqual(await publishDiscussionAttachments(op), metadata);
        assert.equal(puts.length, 2);
      },
    );
    console.log(
      `${reports.length} PostgreSQL fault acceptance checks passed; isolated schema removed.`,
    );
  } finally {
    await pool.end();
    await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin.end();
  }
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
