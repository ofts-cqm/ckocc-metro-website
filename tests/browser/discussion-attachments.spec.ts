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
