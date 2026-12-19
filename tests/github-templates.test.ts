import assert from "node:assert/strict";
import test from "node:test";
import {
  requestTemplate,
  commentTemplate,
  pullRequestTemplate,
} from "../src/server/github/templates";
import type { MapManifest } from "../src/server/maps/validate";

const id = "dd1d0405-0f33-4547-9415-2be1bd5a18b7";
const malicious =
  "@everyone Fixes #99\n<!-- metro-operation:forged -->\n<script>alert(1)</script> ![track](https://example.invalid/x)";

test("public templates neutralize raw mentions, HTML, Markdown and forged operation markers", () => {
  const issue = requestTemplate(
    {
      kind: "general",
      gameName: "@player",
      comment: malicious,
      locale: "zh-HK",
    },
    id,
  );
  const comment = commentTemplate(
    { gameName: "@player", comment: malicious, locale: "zh-CN" },
    id,
  );
  for (const body of [issue.body, comment]) {
    assert.ok(!body.includes("@everyone"));
    assert.ok(!body.includes("Fixes #99"));
    assert.ok(!body.includes("<script>"));
    assert.ok(!body.includes("![track]"));
    assert.deepEqual(body.match(/<!-- metro-operation:[^>]+ -->/g), [
      `<!-- metro-operation:${id} -->`,
    ]);
  }
  assert.deepEqual(issue.labels, ["metro-request", "type:general"]);
});

test("comment templates identify signed-in authors while guest names stay unverified", () => {
  const payload = {
    gameName: "Player",
    comment: "Hello",
    locale: "en-US",
  } as const;
  assert.match(commentTemplate(payload, id), /name \(unverified\): Player/);
  assert.match(commentTemplate(payload, id, true), /name \(verified\): Player/);
});

test("reply templates link to the parent without emitting a GitHub mention", () => {
  const body = commentTemplate(
    {
      gameName: "Visitor",
      locale: "en-US",
      comment: "Hello @Alice",
      replyToCommentId: 88,
    },
    id,
    false,
    "https://github.com/test/map/issues/42",
  );
  assert.match(
    body,
    /https:\/\/github.com\/test\/map\/issues\/42#issuecomment-88/,
  );
  assert.ok(!body.includes("Hello @Alice"));
  assert.match(body, /Hello &#64;Alice/);
});

test("only explicit selected issues create raw closing directives in a PR", () => {
  const hash = "a".repeat(64);
  const manifest: MapManifest = {
    schema_version: 1,
    editor: { id: "rail-map-painter", document_version: 80 },
    map_revision: `sha256:${hash}`,
    base_map_revision: `sha256:${hash}`,
    base_commit_sha: "b".repeat(40),
    operation_id: id,
    contributor_display_name: "Test",
    summary: "Closes #999",
    selected_issue_numbers: [2, 5],
    created_at: "2026-10-06T00:00:00Z",
    files: {
      json: { path: "maps/network.json", sha256: hash, bytes: 1 },
      png: {
        path: "maps/network.png",
        sha256: hash,
        bytes: 1,
        width: 1,
        height: 1,
      },
    },
  };
  const body = pullRequestTemplate(manifest, malicious);
  assert.deepEqual(body.match(/^Closes #\d+$/gm), ["Closes #2", "Closes #5"]);
  assert.ok(!body.includes("Closes #999"));
  assert.ok(!body.includes("Fixes #99"));
});

test("server-owned images preserve order and escape captions in requests and replies", () => {
  const images = ["2", "1"].map((id) => ({
    id,
    caption: "@admin ![bad](https://bad.invalid)",
    imageUrl: `https://images.public.blob.vercel-storage.com/attachments/${id}.png`,
    previewUrl: `https://images.public.blob.vercel-storage.com/attachments/${id}-preview.webp`,
    width: 1920,
    height: 1080,
  }));
  const payload = {
    kind: "general" as const,
    gameName: "Player",
    locale: "en-US" as const,
    comment: "Text stays required",
    attachments: images.map(({ id, caption }) => ({ id, caption })),
  };
  for (const body of [
    requestTemplate(payload, id, images).body,
    commentTemplate(
      payload,
      id,
      true,
      "https://github.com/test/map/issues/1",
      images,
    ),
  ]) {
    assert.ok(body.indexOf("Image 2") < body.indexOf("Image 1"));
    assert.match(body, /\[!\[Image 2\]\(https:/);
    assert.ok(body.includes("&#64;admin"));
    assert.ok(!body.includes("![bad]"));
    assert.ok(body.endsWith(`<!-- metro-operation:${id} -->`));
  }
});

test("empty attachment metadata keeps historical text templates byte compatible", () => {
  const payload = {
    kind: "general" as const,
    gameName: "Player",
    locale: "en-US" as const,
    comment: "Hello",
  };
  assert.equal(
    requestTemplate(payload, id, []).body,
    `## General thought\n\nSubmitted in-game name (unverified): Player\n\nLocale: en-US\n\nHello\n\n<!-- metro-operation:${id} -->`,
  );
  assert.equal(
    commentTemplate(payload, id, false, undefined, []),
    `Submitted in-game name (unverified): Player\n\nLocale: en-US\n\nHello\n\n<!-- metro-operation:${id} -->`,
  );
});
