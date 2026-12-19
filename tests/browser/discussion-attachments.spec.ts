import { expect, test, type Page } from "playwright/test";

async function setup(page: Page, expired = false) {
  const posted: unknown[] = [];
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: 'window.turnstile = { render: (_element, options) => { options.callback("test-challenge"); return "test-widget"; }, remove: () => {} };',
    }),
  );
  await page.route("**/api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/auth/session")
      await route.fulfill({
        json: {
          user: {
            id: "player",
            name: "Builder",
            email: "builder@example.invalid",
            role: "subscriber",
          },
        },
      });
    else if (path === "/api/attachments/config")
      await route.fulfill({
        json: { maxImages: 2, maxBytes: 2097152, maxPixels: 4000000 },
      });
    else if (path === "/api/attachments")
      await route.fulfill({
        json: {
          attachments: expired
            ? []
            : [
                {
                  id: "1",
                  status: "ready",
                  previewUrl: "/gallery/line-2-640.webp",
                },
              ],
        },
      });
    else if (path === "/api/notifications")
      await route.fulfill({ json: { notifications: [], unreadCount: 0 } });
    else if (path === "/api/mentions")
      await route.fulfill({ json: { suggestions: [], remaining: 3 } });
    else if (path === "/api/requests") {
      posted.push(route.request().postDataJSON());
      await route.fulfill({
        status: 503,
        json: { error: { code: "service_unavailable" } },
      });
    } else if (path === "/api/issues/42")
      await route.fulfill({
        json: {
          issue: {
            number: 42,
            title: "Station diagram",
            state: "open",
            kind: "general",
            gameName: "Builder",
            createdAt: "2026-12-18T12:00:00Z",
            updatedAt: "2026-12-18T12:00:00Z",
            commentsCount: 0,
            labels: [],
            url: "https://example.invalid/42",
            locked: false,
            body: "Existing text",
            attachments: [
              {
                id: "1",
                imageUrl: "/gallery/line-2-1600.webp",
                previewUrl: "/gallery/line-2-640.webp",
                width: 1600,
                height: 900,
                caption: "Platform signs",
              },
            ],
          },
        },
      });
    else if (path === "/api/issues/42/comments")
      await route.fulfill({ json: { comments: [], page: 1, hasMore: false } });
    else throw new Error(`Unexpected API: ${route.request().method()} ${path}`);
  });
  await page.addInitScript(() => {
    if (sessionStorage.getItem("attachment-fixture")) return;
    sessionStorage.setItem("attachment-fixture", "set");
    sessionStorage.setItem(
      "metro:request-draft-v1",
      JSON.stringify({
        kind: "general",
        gameName: "",
        comment: "Saved station suggestion",
        mentions: [],
        stations: [],
        notifyAdmins: true,
      }),
    );
    sessionStorage.setItem(
      "metro:attachments-request-player",
      JSON.stringify({
        draftId: "request-saved",
        images: [
          {
            key: "saved-1",
            id: "1",
            name: "station.webp",
            caption: "Platform signs",
            status: "ready",
            previewUrl: "/gallery/line-2-640.webp",
          },
        ],
      }),
    );
  });
  return posted;
}

test("completed images restore with captions and runtime guidance; failed submission keeps draft", async ({
  page,
}) => {
  const posted = await setup(page);
  await page.goto("/en-us/requests/new");
  await expect(
    page.getByText("Up to 2 images · 2 MiB each · 4,000,000 pixels each"),
  ).toBeVisible();
  await expect(page.getByLabel("Caption (optional)")).toHaveValue(
    "Platform signs",
  );
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    attachmentDraftId: "request-saved",
    attachments: [{ id: "1", caption: "Platform signs" }],
  });
  await page.reload();
  await expect(page.locator("textarea[name=comment]")).toHaveValue(
    "Saved station suggestion",
  );
  await expect(page.getByLabel("Caption (optional)")).toHaveValue(
    "Platform signs",
  );
});

test("expired image blocks submission until explicitly removed without losing text", async ({
  page,
}) => {
  await setup(page, true);
  await page.goto("/en-us/requests/new");
  await expect(
    page.getByText(
      "This image is no longer available. Select it again or remove it before submitting.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "Remove image" }).click();
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toBeEnabled();
  await expect(page.locator("textarea[name=comment]")).toHaveValue(
    "Saved station suggestion",
  );
});

test("full-resolution viewer opens and Escape restores focus", async ({
  page,
}) => {
  await setup(page);
  await page.goto("/en-us/issues/42");
  const open = page.getByRole("button", {
    name: "Open full-resolution image: Platform signs",
  });
  await open.click();
  await expect(page.locator("dialog")).toBeVisible();
  await expect(page.locator("dialog img")).toHaveAttribute(
    "src",
    "/gallery/line-2-1600.webp",
  );
  await page.keyboard.press("Escape");
  await expect(page.locator("dialog")).not.toBeVisible();
  await expect(open).toBeFocused();
});

// The SDK runs unchanged; these routes emulate its token, direct-upload and
// completion boundaries. Nothing is sent to Blob or GitHub.
async function uploadMock(page: Page) {
  const images = new Map<
    string,
    { id: string; status: string; previewUrl: string }
  >();
  images.set("1", {
    id: "1",
    status: "ready",
    previewUrl: "/gallery/line-2-640.webp",
  });
  let nextId = 2;
  const calls = { reserves: 0, uploads: 0, completions: 0, deletes: 0 };
  const behavior = {
    failReservation: false,
    failComplete: false,
    pause: false,
  };
  let release: (() => void) | undefined;
  await page.route("https://vercel.com/api/blob/**", async (route) => {
    calls.uploads++;
    if (behavior.pause)
      await new Promise<void>((resolve) => {
        release = resolve;
      });
    await route.fulfill({
      json: {
        url: "https://fixture.private.blob.vercel-storage.com/image.webp",
        downloadUrl:
          "https://fixture.private.blob.vercel-storage.com/image.webp",
        pathname: "attachments/image.webp",
        contentType: "image/webp",
        contentDisposition: "inline",
      },
    });
  });
  await page.route("**/api/attachments**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === "/api/attachments/config")
      await route.fulfill({
        json: { maxImages: 3, maxBytes: 2097152, maxPixels: 4000000 },
      });
    else if (path === "/api/attachments")
      await route.fulfill({ json: { attachments: [...images.values()] } });
    else if (path === "/api/attachments/reserve") {
      calls.reserves++;
      if (behavior.failReservation)
        return route.fulfill({
          status: 401,
          json: { error: { code: "unauthorized" } },
        });
      const id = String(nextId++);
      images.set(id, {
        id,
        status: "reserved",
        previewUrl: "/gallery/line-2-640.webp",
      });
      await route.fulfill({ json: { id, pathname: `attachments/${id}.webp` } });
    } else if (path === "/api/attachments/token")
      await route.fulfill({
        json: {
          type: "blob.generate-client-token",
          clientToken: "vercel_blob_client_fixture_test",
        },
      });
    else if (path === "/api/attachments/complete") {
      calls.completions++;
      if (behavior.failComplete)
        return route.fulfill({
          status: 503,
          json: { error: { code: "service_unavailable" } },
        });
      const image = images.get(route.request().postDataJSON().id)!;
      image.status = "ready";
      await route.fulfill({ json: image });
    } else if (route.request().method() === "DELETE") {
      calls.deletes++;
      images.delete(path.split("/").pop()!);
      await route.fulfill({ json: { removed: true } });
    } else await route.fallback();
  });
  return { calls, behavior, resume: () => release?.() };
}

async function transferImage(
  page: Page,
  mode: "drop" | "paste",
  buffer: Buffer,
) {
  await page.evaluate(
    ({ mode, bytes }) => {
      const transfer = new DataTransfer();
      transfer.items.add(
        new File([new Uint8Array(bytes)], `${mode}.webp`, {
          type: "image/webp",
        }),
      );
      const form = document.querySelector(
        "form.request-form, .reply-panel form",
      )!;
      form.dispatchEvent(
        mode === "drop"
          ? new DragEvent("drop", {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            })
          : new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            }),
      );
    },
    { mode, bytes: [...buffer] },
  );
}

import { readFile } from "node:fs/promises";
import { attachmentMessages } from "../../src/lib/attachment-messages";

for (const locale of ["en-us", "zh-cn", "zh-hk"] as const) {
  test(`${locale} selection, drop and paste preserve captions, show progress and enforce count`, async ({
    page,
  }) => {
    await setup(page);
    const uploads = await uploadMock(page);
    const m = attachmentMessages(locale);
    const buffer = await readFile("public/gallery/line-2-640.webp");
    await page.goto(`/${locale}/requests/new`);
    await page.getByRole("button", { name: m.remove, exact: true }).click();
    uploads.behavior.pause = true;
    await page.getByLabel(m.choose, { exact: true }).setInputFiles({
      name: "selection.webp",
      mimeType: "image/webp",
      buffer,
    });
    await expect(
      page.getByRole("progressbar", { name: m.uploading }),
    ).toBeVisible();
    await expect.poll(() => uploads.calls.uploads).toBe(1);
    uploads.behavior.pause = false;
    uploads.resume();
    await expect(page.getByText(m.ready, { exact: true })).toHaveCount(1);
    await transferImage(page, "drop", buffer);
    await expect(page.getByText(m.ready, { exact: true })).toHaveCount(2);
    await transferImage(page, "paste", buffer);
    await expect(page.getByText(m.ready, { exact: true })).toHaveCount(3);
    await page.getByLabel(m.caption).first().fill("中環 Central — Platform 2");
    await transferImage(page, "paste", buffer);
    await expect(page.getByText(m.count, { exact: true })).toBeVisible();
    expect(uploads.calls.reserves).toBe(3);
    await page.reload();
    await expect(page.getByLabel(m.caption).first()).toHaveValue(
      "中環 Central — Platform 2",
    );
    await expect(page.getByText(m.ready, { exact: true })).toHaveCount(3);
    const stored = await page.evaluate(() =>
      sessionStorage.getItem("metro:attachments-request-player"),
    );
    expect(stored).not.toContain("data:");
    expect(stored).not.toContain("blob:");
    for (const [label, width, height] of [
      ["desktop", 1440, 1000],
      ["mobile", 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page
        .getByRole("region", { name: m.title, exact: true })
        .screenshot({
          path: `/tmp/discussion-attachments-${locale}-${label}-composer.png`,
        });
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        ),
      ).toBe(true);
    }
    await page.goto(`/${locale}/issues/42`);
    for (const [label, width, height] of [
      ["desktop", 1440, 1000],
      ["mobile", 390, 844],
    ] as const) {
      await page.setViewportSize({ width, height });
      await page
        .getByRole("button", { name: `${m.enlarge}: Platform signs` })
        .click();
      await expect(page.locator("dialog img")).toBeVisible();
      await expect
        .poll(() =>
          page
            .locator("dialog img")
            .evaluate(
              (image: HTMLImageElement) =>
                image.complete && image.naturalWidth > 0,
            ),
        )
        .toBe(true);
      await page.screenshot({
        path: `/tmp/discussion-attachments-${locale}-${label}-viewer.png`,
      });
      await page.keyboard.press("Escape");
    }
  });
}

test("upload completion failure retries without reupload and expired session retains text and completed images", async ({
  page,
}) => {
  await setup(page);
  const upload = await uploadMock(page);
  await page.goto("/en-us/requests/new");
  upload.behavior.failComplete = true;
  await page
    .getByLabel("Choose images", { exact: true })
    .setInputFiles("public/gallery/line-2-640.webp");
  await expect(
    page.getByRole("button", { name: "Retry upload" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toBeDisabled();
  upload.behavior.failComplete = false;
  await page.getByRole("button", { name: "Retry upload" }).click();
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
  expect(upload.calls.reserves).toBe(1);
  expect(upload.calls.uploads).toBe(1);
  upload.behavior.failReservation = true;
  await page
    .getByLabel("Choose images", { exact: true })
    .setInputFiles("public/gallery/line-2-640.webp");
  await expect(
    page.getByRole("button", { name: "Retry upload" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(2);
  await expect(page.locator("textarea[name=comment]")).toHaveValue(
    "Saved station suggestion",
  );
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toBeDisabled();
  await page
    .getByRole("button", { name: "Remove image", exact: true })
    .last()
    .click();
  await expect(
    page.getByRole("button", { name: "Submit request" }),
  ).toBeEnabled();
});

import { catalogs } from "../../src/lib/i18n";
import sharp from "sharp";

test("line station order, notes and completed caption survive locale change, reload and failed submit", async ({
  page,
}) => {
  const posted = await setup(page);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("line-fixture")) return;
    sessionStorage.setItem("line-fixture", "set");
    sessionStorage.setItem(
      "metro:request-draft-v1",
      JSON.stringify({
        kind: "line-update",
        gameName: "",
        lineName: "Harbour line",
        lineNumber: "04A",
        lineType: "double-track-rail",
        operation: "add",
        notifyAdmins: true,
        defaultDimension: "overworld",
        notes: "Preserve the interchange",
        stations: [
          {
            id: "first",
            chineseName: "甲站",
            englishName: "Alpha",
            x: "12",
            z: "34",
            dimension: "overworld",
          },
          {
            id: "second",
            chineseName: "乙站",
            englishName: "Beta",
            x: "56",
            z: "78",
            dimension: "overworld",
          },
        ],
      }),
    );
  });
  await page.goto("/en-us/requests/new");
  await page.getByRole("button", { name: "Move station up: 2" }).click();
  await page.locator(".language-select select").selectOption("zh-hk");
  await expect(page).toHaveURL(/zh-hk/);
  await page.reload();
  await expect(
    page.getByLabel(catalogs["zh-hk"].chineseName, { exact: true }).first(),
  ).toHaveValue("乙站");
  await expect(
    page.getByLabel(attachmentMessages("zh-hk").caption),
  ).toHaveValue("Platform signs");
  await page
    .getByRole("button", { name: catalogs["zh-hk"].submit, exact: true })
    .click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    kind: "line-update",
    lineNumber: "04A",
    notes: "Preserve the interchange",
    stations: [{ chineseName: "乙站" }, { chineseName: "甲站" }],
    attachments: [{ id: "1", caption: "Platform signs" }],
  });
  await expect(
    page.getByLabel(catalogs["zh-hk"].chineseName, { exact: true }).first(),
  ).toHaveValue("乙站");
});

test("reply image and selected mention survive locale change and failed submission", async ({
  page,
}) => {
  await setup(page);
  await uploadMock(page);
  const posted: unknown[] = [];
  await page.route("**/api/mentions**", (route) =>
    route.fulfill({
      json: {
        remaining: 3,
        suggestions: [
          { id: "alice", name: "Alice Player", role: "collaborator" },
        ],
      },
    }),
  );
  await page.route("**/api/issues/42/comments", async (route) => {
    if (route.request().method() === "GET")
      return route.fulfill({ json: { comments: [], page: 1, hasMore: false } });
    posted.push(route.request().postDataJSON());
    await route.fulfill({
      status: 503,
      json: { error: { code: "service_unavailable" } },
    });
  });
  await page.goto("/en-us/issues/42");
  await page.locator(".reply-panel textarea").fill("Hello @Ali");
  await page.getByRole("option", { name: /Alice Player/ }).click();
  await transferImage(
    page,
    "paste",
    await readFile("public/gallery/line-2-640.webp"),
  );
  await expect(page.getByText("Ready", { exact: true })).toHaveCount(1);
  await page.getByLabel("Caption (optional)").fill("Reply diagram");
  await page.locator(".language-select select").selectOption("zh-cn");
  await expect(page).toHaveURL(/zh-cn/);
  await page.reload();
  await expect(page.locator(".reply-panel textarea")).toHaveValue(
    "Hello @Alice Player",
  );
  await page
    .getByRole("button", { name: catalogs["zh-cn"].postComment, exact: true })
    .click();
  await expect.poll(() => posted.length).toBe(1);
  expect(posted[0]).toMatchObject({
    comment: "Hello @Alice Player",
    mentions: [{ userId: "alice", start: 6, end: 19 }],
    attachments: [{ id: "2", caption: "Reply diagram" }],
  });
  await expect(
    page.getByLabel(attachmentMessages("zh-cn").caption),
  ).toHaveValue("Reply diagram");
});

for (const locale of ["en-us", "zh-cn", "zh-hk"] as const) {
  test(`${locale} administrator removal retains image through fresh-auth rejection then hides it on success`, async ({
    page,
  }) => {
    await setup(page);
    const m = attachmentMessages(locale);
    let fresh = false;
    await page.route("**/api/auth/session", (route) =>
      route.fulfill({
        json: {
          user: {
            id: "admin",
            name: "Administrator",
            email: "admin@example.invalid",
            role: "admin",
          },
        },
      }),
    );
    await page.route("**/api/attachments/1", (route) =>
      route.fulfill(
        fresh
          ? { json: { removed: true, cleanupPending: true } }
          : { status: 403, json: { error: { code: "fresh_auth_required" } } },
      ),
    );
    page.on("dialog", (dialog) => dialog.accept());
    await page.goto(`/${locale}/issues/42`);
    await page.getByRole("button", { name: m.removePublished }).click();
    await expect(
      page.getByRole("link", { name: catalogs[locale].signInAgain }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", {
        name: `${m.enlarge}: Platform signs`,
      }),
    ).toBeVisible();
    fresh = true;
    await page.getByRole("button", { name: m.removePublished }).click();
    await expect(
      page.getByRole("button", {
        name: `${m.enlarge}: Platform signs`,
      }),
    ).toHaveCount(0);
    await expect(page.getByText(m.cleanupPending)).toBeVisible();
    await expect(
      page.getByRole("link", { name: catalogs[locale].signInAgain }),
    ).toHaveCount(0);
  });
}

test("dense station labels can be viewed at native resolution on mobile", async ({
  page,
}) => {
  await setup(page);
  const diagram = await sharp(
    Buffer.from(
      `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="1600" height="900" fill="white"/><text x="35" y="50" font-family="sans-serif" font-size="30">Central interchange — Platform 2</text><path d="M40 180 H1500" fill="none" stroke="#176ba0" stroke-width="14"/><circle cx="180" cy="180" r="24" fill="white" stroke="#176ba0" stroke-width="8"/><text x="100" y="240" font-family="sans-serif" font-size="24">Harbour: x=128, z=-64</text><text x="100" y="280" font-family="sans-serif" font-size="24">Eastbound connection</text></svg>`,
    ),
  )
    .png()
    .toBuffer();
  await page.route("**/gallery/line-2-1600.webp", (route) =>
    route.fulfill({ contentType: "image/png", body: diagram }),
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/en-us/issues/42");
  await page
    .getByRole("button", { name: "Open full-resolution image: Platform signs" })
    .click();
  await page.getByRole("button", { name: "View at original size" }).click();
  await expect
    .poll(() =>
      page
        .locator("dialog img")
        .evaluate(
          (image: HTMLImageElement) => image.getBoundingClientRect().width,
        ),
    )
    .toBe(1600);
  await page.screenshot({
    path: "/tmp/discussion-attachments-mobile-labels-native.png",
  });
  await page.getByRole("button", { name: "Fit image to screen" }).click();
  expect(
    await page
      .locator("dialog img")
      .evaluate((image) => image.getBoundingClientRect().width),
  ).toBeLessThan(390);
});
