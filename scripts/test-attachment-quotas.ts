/** Isolated local PostgreSQL quota/account acceptance. Blob and session transport
 * are simulated; authorization, handlers, accounting and image decoding are real.
 * node --env-file-if-exists=.env.local --experimental-test-module-mocks --conditions=react-server --import tsx scripts/test-attachment-quotas.ts
 */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { mock } from "node:test";
import { Pool, type PoolClient } from "pg";
import sharp from "sharp";
import { AppError } from "../src/server/http";

const connectionString =
  process.env.ATTACHMENT_TEST_DATABASE_URL || process.env.DATABASE_URL;
if (
  !connectionString ||
  !["localhost", "127.0.0.1", "[::1]"].includes(
    new URL(connectionString).hostname,
  )
)
  throw new Error(
    "Quota acceptance requires a local test PostgreSQL connection.",
  );
const schema = `attachment_quotas_${process.pid}_${Date.now()}`;
const admin = new Pool({ connectionString });
const pool = new Pool({
  connectionString,
  options: `-c search_path=${schema}`,
  max: 12,
});
const query = (sql: string, params: unknown[] = []) => pool.query(sql, params);
const transaction = async <T>(fn: (client: PoolClient) => Promise<T>) => {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
};
mock.module("../src/server/db/index.ts", {
  namedExports: { query, transaction },
});
// Only session transport is fake. requireUser/getActiveUser run their actual SQL.
mock.module("../src/server/auth/config.ts", {
  namedExports: {
    getAuth: () => ({
      api: {
        getSession: async ({ headers }: { headers: Headers }) => {
          const id = headers.get("x-test-account");
          return id
            ? {
                user: { id },
                session: {
                  id,
                  createdAt: new Date(
                    headers.get("x-test-created") || Date.now(),
                  ),
                },
              }
            : null;
        },
      },
    }),
  },
});
mock.module("../src/server/security/index.ts", {
  namedExports: { enforceSameOrigin: () => {} },
});
const objects = new Map<string, Buffer>();
let deletion: "confirmed" | "retained" | "uncertain" = "confirmed";
class MissingBlob extends Error {}
mock.module("../src/server/attachments/camo.ts", {
  namedExports: {
    originsUnavailable: async () => true,
    discoverCamoUrls: async () => [],
    purgeCamoUrls: async () => true,
  },
});
mock.module("@vercel/blob", {
  namedExports: {
    BlobNotFoundError: MissingBlob,
    head: async (path: string) => {
      if (deletion === "uncertain") throw new Error("Injected head timeout");
      const bytes = objects.get(path);
      if (!bytes) throw new MissingBlob();
      return { size: bytes.length, url: `https://attachment.invalid/${path}` };
    },
    get: async (path: string) => {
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
    put: async () => {
      throw new Error("Publication is outside this quota test");
    },
    del: async (paths: string | string[]) => {
      if (deletion === "confirmed")
        for (const path of [paths].flat()) objects.delete(path);
    },
  },
});
// Exercise the real callback closures without minting provider tokens or sending uploads.
mock.module("@vercel/blob/client", {
  namedExports: {
    handleUpload: async (options: {
      body: { payload: { pathname: string; clientPayload: string } };
      onBeforeGenerateToken: (
        path: string,
        payload: string,
      ) => Promise<unknown>;
    }) =>
      options.onBeforeGenerateToken(
        options.body.payload.pathname,
        options.body.payload.clientPayload,
      ),
  },
});
process.env.BLOB_READ_WRITE_TOKEN = "local-fake-private";
process.env.PUBLISHED_BLOB_READ_WRITE_TOKEN = "local-fake-public";
const MIB = 1048576;
const op = "11111111-1111-4111-8111-111111111111";
const code = (name: string) => (e: unknown) =>
  e instanceof AppError && e.code === name;
const request = (
  actor?: string,
  body: unknown = {},
  extra: Record<string, string> = {},
) =>
  new Request("http://localhost/api/attachments", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(actor ? { "x-test-account": actor } : {}),
      ...extra,
    },
    body: JSON.stringify(body),
  });
async function main() {
  const { reserveAttachment, attachmentRecord, admitDiscussionAttachments } =
    await import("../src/server/attachments/store");
  const {
    completeAttachment,
    handleAttachmentUpload,
    deleteRemovedAttachment,
    cleanupAttachments,
    publishDiscussionAttachments,
  } = await import("../src/server/attachments/storage");
  const { postReserve, postComplete, getConfig, deleteImage } =
    await import("../src/server/attachments/handlers");
  const { requireCollaborator } = await import("../src/server/auth/authorize");
  const { validateAttachment } =
    await import("../src/server/attachments/validate");
  const png = await sharp({
    create: { width: 10, height: 10, channels: 3, background: "red" },
  })
    .png()
    .toBuffer();
  const policy = { maxImages: 5, maxBytes: 10 * MIB, maxPixels: 32000000 };
  const envKeys = [
    "ATTACHMENTS_MAX_IMAGES_PER_POST",
    "ATTACHMENTS_MAX_IMAGE_MIB",
    "ATTACHMENTS_MAX_IMAGE_PIXELS",
    "ATTACHMENTS_DAILY_ACCOUNT_MIB",
    "ATTACHMENTS_STORAGE_BUDGET_MIB",
  ];
  async function reset() {
    await query("DELETE FROM metro_attachments");
    objects.clear();
    deletion = "confirmed";
    for (const key of envKeys) delete process.env[key];
    await query("UPDATE metro_profiles SET active=true");
  }
  async function ready(actor = "subscriber", draft = "draft") {
    const row = await reserveAttachment(
      actor,
      draft,
      png.length + 1000,
      "image/png",
    );
    objects.set(row.pathname, png);
    return completeAttachment(row.id, actor);
  }
  const admit = (
    id: string,
    actor: string | null = "subscriber",
    draft = "draft",
  ) =>
    transaction((c) =>
      admitDiscussionAttachments(c, op, actor, [{ id, caption: "" }], draft),
    );
  const token = (row: { id: string; pathname: string }, actor?: string) =>
    handleAttachmentUpload(request(actor), {
      type: "blob.generate-client-token",
      payload: {
        pathname: row.pathname,
        clientPayload: JSON.stringify({ id: row.id }),
        multipart: false,
      },
    });
  let count = 0;
  async function check(name: string, fn: () => Promise<void>) {
    await reset();
    await fn();
    count++;
    console.log(`PASS ${name}`);
  }
  try {
    await admin.query(`CREATE SCHEMA ${schema}`);
    await query(`CREATE TABLE "user"(id text PRIMARY KEY, email text, name text);
      CREATE TABLE metro_profiles(user_id text PRIMARY KEY REFERENCES "user" ON DELETE CASCADE, active boolean NOT NULL DEFAULT true, role text, auth_version int DEFAULT 1);
      CREATE TABLE "session"(id text PRIMARY KEY,"userId" text,"expiresAt" timestamptz,"authVersion" int);
      CREATE TABLE metro_operations(id uuid PRIMARY KEY);
      CREATE TABLE metro_uploads(id text PRIMARY KEY, charged_bytes bigint);
      INSERT INTO metro_uploads VALUES('map-existing',12345);`);
    for (const actor of [
      "subscriber",
      "collaborator",
      "admin",
      "other",
      "deleted",
    ]) {
      await query('INSERT INTO "user" VALUES($1,$2,$1)', [
        actor,
        `${actor}@example.invalid`,
      ]);
      await query("INSERT INTO metro_profiles(user_id,role) VALUES($1,$2)", [
        actor,
        ["other", "deleted"].includes(actor) ? "subscriber" : actor,
      ]);
      await query(
        "INSERT INTO \"session\" VALUES($1,$1,now()+interval '1 day',1)",
        [actor],
      );
    }
    await query("INSERT INTO metro_operations VALUES($1)", [op]);
    for (const migration of [
      "008_discussion_attachments.sql",
      "009_attachment_publication_checkpoints.sql",
      "010_attachment_camo_cleanup.sql",
    ])
      await query(await readFile(`migrations/${migration}`, "utf8"));
    await check(
      "concurrent daily reservations include outstanding uploads and cannot overbook",
      async () => {
        process.env.ATTACHMENTS_DAILY_ACCOUNT_MIB = "1";
        const results = await Promise.allSettled(
          Array.from({ length: 10 }, (_, i) =>
            reserveAttachment("subscriber", `draft${i}`, MIB / 4, "image/png"),
          ),
        );
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 4);
        for (const r of results)
          if (r.status === "rejected")
            assert.ok(code("attachment_daily_quota")(r.reason));
        assert.equal(
          (
            await query(
              "SELECT sum(daily_bytes)::text n FROM metro_attachments",
            )
          ).rows[0].n,
          String(MIB),
        );
      },
    );
    await check(
      "concurrent global reservations span accounts and include outstanding storage",
      async () => {
        process.env.ATTACHMENTS_STORAGE_BUDGET_MIB = "8";
        const results = await Promise.allSettled(
          Array.from({ length: 12 }, (_, i) =>
            reserveAttachment(
              i % 2 ? "subscriber" : "other",
              `draft${i}`,
              MIB,
              "image/png",
            ),
          ),
        );
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
        for (const r of results)
          if (r.status === "rejected")
            assert.ok(code("attachment_storage_quota")(r.reason));
        assert.equal(
          (
            await query(
              "SELECT sum(charged_bytes)::text n FROM metro_attachments",
            )
          ).rows[0].n,
          String(8 * MIB),
        );
      },
    );
    await check(
      "count admission remains bounded under concurrent reservations",
      async () => {
        process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "2";
        const results = await Promise.allSettled(
          Array.from({ length: 8 }, () =>
            reserveAttachment("subscriber", "draft", png.length, "image/png"),
          ),
        );
        assert.equal(results.filter((r) => r.status === "fulfilled").length, 2);
        for (const r of results)
          if (r.status === "rejected")
            assert.ok(code("attachment_count")(r.reason));
      },
    );
    await check(
      "actual decoded bytes release excess reservation without resetting daily allowance",
      async () => {
        const row = await ready();
        const validated = await validateAttachment(png, policy);
        assert.equal(Number(row.daily_bytes), png.length);
        assert.equal(
          Number(row.charged_bytes),
          png.length * 2 + validated.preview.length,
        );
        assert.ok(Number(row.charged_bytes) < Number(row.reserved_bytes));
        await query(
          "UPDATE metro_attachments SET status='removed' WHERE id=$1",
          [row.id],
        );
        assert.equal(await deleteRemovedAttachment(row.id), true);
        const deleted = await attachmentRecord(row.id);
        assert.equal(Number(deleted.charged_bytes), 0);
        assert.equal(Number(deleted.daily_bytes), png.length);
        process.env.ATTACHMENTS_DAILY_ACCOUNT_MIB = "1";
        await assert.rejects(
          reserveAttachment("subscriber", "new", MIB, "image/png"),
          code("attachment_daily_quota"),
        );
        await query(
          "UPDATE metro_attachments SET created_at=now()-interval '2 days'",
        );
        await reserveAttachment("subscriber", "new", MIB, "image/png");
      },
    );
    await check(
      "storage is released only after confirmed deletion, not success responses or uncertain HEAD",
      async () => {
        const row = await ready();
        await query(
          "UPDATE metro_attachments SET status='removed' WHERE id=$1",
          [row.id],
        );
        deletion = "retained";
        assert.equal(await deleteRemovedAttachment(row.id), false);
        assert.equal(
          (await attachmentRecord(row.id)).charged_bytes,
          row.charged_bytes,
        );
        deletion = "uncertain";
        await assert.rejects(
          deleteRemovedAttachment(row.id),
          /Injected head timeout/,
        );
        assert.equal(
          (await attachmentRecord(row.id)).charged_bytes,
          row.charged_bytes,
        );
        deletion = "confirmed";
        assert.equal(await deleteRemovedAttachment(row.id), true);
        assert.equal(Number((await attachmentRecord(row.id)).charged_bytes), 0);
      },
    );
    await check(
      "expiry cleanup retains admitted, pending and uncertain attachments",
      async () => {
        const expired = await ready("subscriber", "expired");
        const pending = await ready("subscriber", "pending");
        await admit(pending.id, "subscriber", "pending");
        const uncertain = await ready("subscriber", "uncertain");
        await query(
          "UPDATE metro_attachments SET expires_at=now()-interval '1 day'",
        );
        await query(
          "UPDATE metro_attachments SET status='removed',publication_unknown=true WHERE id=$1",
          [uncertain.id],
        );
        assert.equal(await cleanupAttachments(), 1);
        assert.equal((await attachmentRecord(expired.id)).status, "deleted");
        assert.equal((await attachmentRecord(pending.id)).status, "ready");
        assert.equal(
          (await attachmentRecord(uncertain.id)).charged_bytes,
          uncertain.charged_bytes,
        );
      },
    );
    await check(
      "guest routes and attachment references are rejected; all active roles complete and admit",
      async () => {
        const body = {
          draftId: "draft",
          bytes: png.length,
          contentType: "image/png",
        };
        assert.equal((await postReserve(request(undefined, body))).status, 401);
        assert.equal(
          (await postComplete(request(undefined, { id: "1" }))).status,
          401,
        );
        await assert.rejects(admit("1", null), code("unauthorized"));
        for (const actor of ["subscriber", "collaborator", "admin"]) {
          const response = await postReserve(request(actor, body));
          assert.equal(response.status, 201);
          const row = await attachmentRecord((await response.json()).id);
          await assert.rejects(token(row), code("unauthorized"));
          const issued = (await token(row, actor)) as unknown as {
            maximumSizeInBytes: number;
          };
          assert.equal(issued.maximumSizeInBytes, png.length);
          objects.set(row.pathname, png);
          assert.equal(
            (await postComplete(request(actor, { id: row.id }))).status,
            200,
          );
          await admit(row.id, actor);
        }
        await assert.rejects(
          requireCollaborator(request("subscriber")),
          code("forbidden"),
        );
      },
    );
    await check(
      "cross-account token, completion, draft and submission references are rejected",
      async () => {
        const row = await reserveAttachment(
          "subscriber",
          "draft",
          png.length,
          "image/png",
        );
        await assert.rejects(token(row, "other"), code("attachment_not_found"));
        objects.set(row.pathname, png);
        assert.equal(
          (await postComplete(request("other", { id: row.id }))).status,
          404,
        );
        await completeAttachment(row.id, "subscriber");
        await assert.rejects(
          admit(row.id, "other"),
          code("attachment_not_ready"),
        );
        await assert.rejects(
          admit(row.id, "subscriber", "wrong"),
          code("attachment_not_ready"),
        );
        assert.equal((await attachmentRecord(row.id)).operation_id, null);
      },
    );
    await check(
      "disabled accounts fail reservation, token, completion, submission and queued publication",
      async () => {
        const row = await ready();
        const uploading = await reserveAttachment(
          "subscriber",
          "uploading",
          png.length,
          "image/png",
        );
        await query(
          "UPDATE metro_profiles SET active=false WHERE user_id='subscriber'",
        );
        await assert.rejects(
          reserveAttachment("subscriber", "new", 1, "image/png"),
          code("unauthorized"),
        );
        await assert.rejects(
          token(uploading, "subscriber"),
          code("unauthorized"),
        );
        await assert.rejects(completeAttachment(row.id), code("unauthorized"));
        await assert.rejects(admit(row.id), code("unauthorized"));
        await query(
          "UPDATE metro_attachments SET operation_id=$1 WHERE id=$2",
          [op, row.id],
        );
        await assert.rejects(
          publishDiscussionAttachments({ id: op, actor_id: "subscriber" }),
          code("unauthorized"),
        );
      },
    );
    await check(
      "deleted accounts lose tokens, completion and submission; orphan draft cleanup releases storage",
      async () => {
        const row = await ready("deleted");
        const uploading = await reserveAttachment(
          "deleted",
          "uploading",
          png.length,
          "image/png",
        );
        await query("DELETE FROM \"user\" WHERE id='deleted'");
        await assert.rejects(token(uploading, "deleted"), code("unauthorized"));
        await assert.rejects(completeAttachment(row.id), code("unauthorized"));
        await assert.rejects(admit(row.id, "deleted"), code("unauthorized"));
        assert.equal(await cleanupAttachments(), 2);
        assert.equal((await attachmentRecord(row.id)).owner_id, null);
        assert.equal((await attachmentRecord(row.id)).status, "deleted");
      },
    );
    await check(
      "effective config, token byte limits and submission limits change without rebuild",
      async () => {
        assert.deepEqual(await (await getConfig()).json(), policy);
        const row = await reserveAttachment(
          "subscriber",
          "draft",
          2 * MIB,
          "image/png",
        );
        process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "2";
        process.env.ATTACHMENTS_MAX_IMAGE_MIB = "1";
        process.env.ATTACHMENTS_MAX_IMAGE_PIXELS = "100";
        assert.deepEqual(await (await getConfig()).json(), {
          maxImages: 2,
          maxBytes: MIB,
          maxPixels: 100,
        });
        await assert.rejects(
          token(row, "subscriber"),
          code("attachment_policy_changed"),
        );
        await assert.rejects(
          reserveAttachment("subscriber", "new", MIB + 1, "image/png"),
          code("attachment_bytes"),
        );
        const accepted = await ready("subscriber", "small");
        process.env.ATTACHMENTS_MAX_IMAGE_PIXELS = "99";
        await assert.rejects(
          admit(accepted.id, "subscriber", "small"),
          code("attachment_policy_changed"),
        );
        assert.equal((await attachmentRecord(accepted.id)).operation_id, null);
        process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "invalid";
        const invalid = await getConfig();
        assert.equal(invalid.status, 503);
        assert.equal(
          (await invalid.json()).error.code,
          "attachment_configuration",
        );
      },
    );
    await check(
      "new submission count, duplicate, pending and expired references are rejected atomically",
      async () => {
        const a = await ready(),
          b = await ready();
        process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "1";
        await assert.rejects(
          transaction((c) =>
            admitDiscussionAttachments(
              c,
              op,
              "subscriber",
              [
                { id: a.id, caption: "" },
                { id: b.id, caption: "" },
              ],
              "draft",
            ),
          ),
          code("attachment_count"),
        );
        process.env.ATTACHMENTS_MAX_IMAGES_PER_POST = "5";
        await assert.rejects(
          transaction((c) =>
            admitDiscussionAttachments(
              c,
              op,
              "subscriber",
              [
                { id: a.id, caption: "" },
                { id: a.id, caption: "" },
              ],
              "draft",
            ),
          ),
          code("attachment_count"),
        );
        const pending = await reserveAttachment(
          "subscriber",
          "draft",
          png.length,
          "image/png",
        );
        await assert.rejects(
          transaction((c) =>
            admitDiscussionAttachments(
              c,
              op,
              "subscriber",
              [
                { id: a.id, caption: "" },
                { id: pending.id, caption: "" },
              ],
              "draft",
            ),
          ),
          code("attachment_not_ready"),
        );
        assert.equal((await attachmentRecord(a.id)).operation_id, null);
        await query(
          "UPDATE metro_attachments SET expires_at=now()-interval '1 second' WHERE id=$1",
          [b.id],
        );
        await assert.rejects(admit(b.id), code("attachment_not_ready"));
      },
    );
    await check(
      "moderation enforces fresh administrator and leaves map accounting untouched",
      async () => {
        const row = await ready();
        await admit(row.id);
        const params = { params: Promise.resolve({ id: row.id }) };
        assert.equal(
          (await deleteImage(request("subscriber"), params)).status,
          403,
        );
        assert.equal(
          (
            await deleteImage(
              request(
                "admin",
                {},
                {
                  "x-test-created": new Date(
                    Date.now() - 20 * 60_000,
                  ).toISOString(),
                },
              ),
              params,
            )
          ).status,
          401,
        );
        assert.equal((await deleteImage(request("admin"), params)).status, 200);
        assert.equal((await attachmentRecord(row.id)).status, "deleted");
        assert.deepEqual((await query("SELECT * FROM metro_uploads")).rows, [
          { id: "map-existing", charged_bytes: "12345" },
        ]);
      },
    );
    console.log(
      `${count} isolated PostgreSQL quota/account checks passed; Blob and session transport simulated.`,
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
