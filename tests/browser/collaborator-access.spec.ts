import { expect, test, type Page } from "playwright/test";
import type { IssueDetail, SessionUser } from "../../src/lib/contracts";

const collaborator: SessionUser = {
  id: "collaborator-id",
  email: "player@example.invalid",
  name: "AccountPlayer",
  role: "collaborator",
};
const createdAt = "2026-10-06T12:00:00Z";

async function mockApi(page: Page, user: SessionUser | null, state = "open") {
  const issue: IssueDetail = {
    number: 42,
    title: "A public station request",
    state: state as IssueDetail["state"],
    kind: "general",
    gameName: "Visitor",
    createdAt,
    updatedAt: createdAt,
    commentsCount: 0,
    labels: ["metro-request", "type:general"],
    url: "https://example.invalid/issues/42",
    locked: false,
    body: "Please add a station.",
  };
  const submissions: Record<string, unknown>[] = [];
  const closeKeys: string[] = [];
  const behavior = { failClose: false, operationStatus: "succeeded" };
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "application/javascript",
      body: 'window.turnstile = { render: (_element, options) => { options.callback("test-challenge"); return "test-widget"; }, remove: () => {} };',
    }),
  );
  await page.route("**/api/**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === "/api/auth/session") {
      await route.fulfill({ json: { user } });
    } else if (path === "/api/attachments/config") {
      await route.fulfill({
        json: { maxImages: 5, maxBytes: 10485760, maxPixels: 32000000 },
      });
    } else if (path === "/api/mentions") {
      const search = new URL(request.url()).searchParams.get("q")?.trim();
      await route.fulfill({
        json: {
          suggestions:
            search && "alice player".startsWith(search.toLowerCase())
              ? [{ id: "alice", name: "Alice Player", role: "collaborator" }]
              : [],
          remaining: user ? null : 3,
        },
      });
    } else if (path === "/api/notifications") {
      await route.fulfill({ json: { notifications: [], unreadCount: 0 } });
    } else if (path === "/api/requests" && request.method() === "POST") {
      submissions.push(request.postDataJSON());
      await route.fulfill({
        status: 202,
        json: { operation: { id: "request-operation" } },
      });
    } else if (path === "/api/issues/42/close" && request.method() === "POST") {
      closeKeys.push(request.headers()["idempotency-key"]);
      expect(request.postDataJSON()).toEqual({});
      await route.fulfill(
        behavior.failClose
          ? { status: 503, json: { error: { code: "SERVICE_UNAVAILABLE" } } }
          : { status: 202, json: { operation: { id: "close-operation" } } },
      );
    } else if (path.startsWith("/api/operations/")) {
      const close = path.endsWith("close-operation");
      if (close && behavior.operationStatus === "succeeded")
        issue.state = "closed";
      await route.fulfill({
        json: {
          operation: {
            id: close ? "close-operation" : "request-operation",
            kind: close ? "close-issue" : "request",
            status: behavior.operationStatus,
            createdAt,
            updatedAt: createdAt,
            result: { number: 42 },
          },
        },
      });
    } else if (path === "/api/issues/42") {
      await route.fulfill({ json: { issue } });
    } else if (path === "/api/issues/42/comments") {
      if (request.method() === "POST") {
        submissions.push(request.postDataJSON());
        await route.fulfill({
          status: 202,
          json: { operation: { id: "comment-operation" } },
        });
      } else {
        await route.fulfill({
          json: { comments: [], page: 1, hasMore: false },
        });
      }
    } else {
      throw new Error(`Unexpected API request: ${request.method()} ${path}`);
    }
  });
  return { submissions, closeKeys, behavior };
}

test("a guest can mention a signed-in user in a general thought", async ({
  page,
}) => {
  const { submissions } = await mockApi(page, null);
  await page.goto("/en-us/requests/new");
  await page.getByRole("textbox", { name: /^In-game name/ }).fill("Visitor");
  const message = page.locator(".request-form textarea[name=comment]");
  await message.fill("Hello @Nobody");
  await expect(page.getByText("User not found")).toBeVisible();
  await message.fill("Hello @Ali");
  await page.getByRole("option", { name: /Alice Player/ }).click();
  await expect(message).toHaveValue("Hello @Alice Player");
  await expect(page.getByText("User not found")).toHaveCount(0);
  await page.getByRole("button", { name: "Submit request" }).click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({
    kind: "general",
    comment: "Hello @Alice Player",
    mentions: [{ userId: "alice", start: 6, end: 19 }],
  });
});

for (const role of ["collaborator", "admin"] as const) {
  test(`${role} sees an immutable account name in both request forms`, async ({
    page,
  }) => {
    const { submissions } = await mockApi(page, { ...collaborator, role });
    await page.addInitScript(() => {
      sessionStorage.setItem(
        "metro:request-draft-v1",
        JSON.stringify({
          kind: "general",
          gameName: "OldDraftPlayer",
          comment: "A saved request",
          lineName: "",
          lineNumber: "",
          lineType: "double-track-rail",
          operation: "add",
          defaultDimension: "overworld",
          stations: [
            {
              id: "first",
              chineseName: "站",
              englishName: "Station",
              x: "1",
              z: "2",
              dimension: "overworld",
            },
          ],
          notes: "",
        }),
      );
    });
    await page.goto("/en-us/requests/new");
    const name = page.getByRole("textbox", {
      name: /^In-game name/,
    });
    await expect(name).toHaveValue("AccountPlayer");
    await expect(name).toBeDisabled();
    await expect(name).toHaveCSS("user-select", "none");
    await expect(name).toHaveCSS("background-color", "rgb(237, 240, 236)");
    await page.getByRole("button", { name: "Submit request" }).click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0].gameName).toBe("AccountPlayer");
    await page.getByRole("button", { name: "Submit another request" }).click();
    await page.getByRole("radio").nth(1).check();
    const notifyAdmins = page.getByRole("checkbox", {
      name: "Notify administrators about this line request",
    });
    await expect(notifyAdmins).toBeChecked();
    if (role === "admin") await notifyAdmins.uncheck();
    await expect(name).toHaveValue("AccountPlayer");
    await expect(name).toBeDisabled();
    await page
      .getByRole("textbox", { name: "Chinese name", exact: true })
      .fill("站");
    await page
      .getByRole("textbox", { name: "X coordinate", exact: true })
      .fill("1");
    await page
      .getByRole("textbox", { name: "Z coordinate", exact: true })
      .fill("2");
    await page.getByRole("button", { name: "Submit request" }).click();
    await expect.poll(() => submissions.length).toBe(2);
    expect(submissions[1]).toMatchObject({
      kind: "line-update",
      gameName: "AccountPlayer",
      notifyAdmins: role !== "admin",
    });
  });

  test(`${role} replies use the disabled account name instead of a restored draft`, async ({
    page,
  }) => {
    const { submissions } = await mockApi(page, { ...collaborator, role });
    await page.addInitScript(() => {
      sessionStorage.setItem(
        "metro:comment-42",
        JSON.stringify({
          gameName: "OldDraftPlayer",
          comment: "A saved reply",
        }),
      );
    });
    await page.goto("/en-us/issues/42");
    const name = page.getByRole("textbox", { name: /^In-game name/ });
    await expect(name).toHaveValue("AccountPlayer");
    await expect(name).toBeDisabled();
    await expect(name).toHaveCSS("user-select", "none");
    await expect(name).toHaveCSS("background-color", "rgb(237, 240, 236)");
    await page.getByRole("button", { name: "Post comment" }).click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({
      gameName: "AccountPlayer",
      comment: "A saved reply",
    });
  });

  test(`${role} can close an open request and see the closed discussion`, async ({
    page,
  }) => {
    const { closeKeys } = await mockApi(page, { ...collaborator, role });
    await page.goto("/en-us/issues/42");
    await page
      .getByRole("button", { name: "Close request", exact: true })
      .click();
    await expect(page.locator(".issue-meta")).toContainText("Closed");
    await expect(
      page.getByText("This discussion is closed to new comments."),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Close request", exact: true }),
    ).toHaveCount(0);
    expect(closeKeys).toHaveLength(1);
  });
}

test("anonymous visitors can choose a name but cannot close requests", async ({
  page,
}) => {
  const { submissions } = await mockApi(page, null);
  await page.goto("/en-us/requests/new");
  const name = page.getByRole("textbox", { name: /^In-game name/ });
  await expect(name).toBeEditable();
  await name.fill("Visitor");
  await page.goto("/en-us/issues/42");
  await expect(
    page.getByRole("heading", { name: "A public station request" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Close request", exact: true }),
  ).toHaveCount(0);
  await expect(name).toHaveValue("");
  await expect(name).toBeEditable();
  await name.fill("ReplyVisitor");
  await page
    .getByRole("textbox", { name: "Your message", exact: true })
    .fill("A visitor reply");
  await page.getByRole("button", { name: "Post comment" }).click();
  await expect.poll(() => submissions.length).toBe(1);
  expect(submissions[0]).toMatchObject({
    gameName: "ReplyVisitor",
    comment: "A visitor reply",
  });
});

test("a failed close retains the discussion and retry uses the same operation key", async ({
  page,
}) => {
  const { closeKeys, behavior } = await mockApi(page, collaborator);
  behavior.failClose = true;
  await page.goto("/en-us/issues/42");
  const close = page.getByRole("button", {
    name: "Close request",
    exact: true,
  });
  await close.click();
  await expect(page.locator(".issue-actions [role=alert]")).toBeVisible();
  await expect(page.locator(".issue-meta")).toContainText("Open");
  behavior.failClose = false;
  await close.click();
  await expect(page.locator(".issue-meta")).toContainText("Closed");
  expect(closeKeys).toHaveLength(2);
  expect(closeKeys[0]).toBe(closeKeys[1]);
});

test("closed requests do not offer a close action", async ({ page }) => {
  await mockApi(page, collaborator, "closed");
  await page.goto("/en-us/issues/42");
  await expect(page.locator(".issue-meta")).toContainText("Closed");
  await expect(
    page.getByRole("button", { name: "Close request", exact: true }),
  ).toHaveCount(0);
});
