import { test, expect } from "@playwright/test";
import fs from "node:fs/promises";
import { mailFixture } from "./helpers/mail-fixture";
const nextMonday = () => {
  const d = new Date();
  d.setDate(d.getDate() + ((8 - d.getDay()) % 7 || 7));
  return d.toLocaleDateString("en-CA");
};
async function boot(page: any, context: any, latency = 0, realUi = false, accounts = 1) {
  const fixture = await mailFixture(context, latency, { accounts });
  fixture.options.realUi = realUi;
  await page.goto("/preview?transport=server");
  if (accounts === 1) await expect(page.locator(".message-row")).toHaveCount(30);
  else await expect(page.locator(".message-row").first()).toBeVisible();
  return fixture;
}
async function calendar(page: any) {
  await page.keyboard.press("0");
  await expect(page.locator(".calendar-day")).toHaveCount(1);
}
async function offer(page: any) {
  await calendar(page);
  await page.getByRole("button", { name: "Find time", exact: true }).click();
  await page.getByLabel("Date", { exact: true }).fill(nextMonday());
  await page
    .getByRole("button", { name: "Check availability", exact: true })
    .click();
  await expect(page.locator(".offer-slots button").first()).toBeVisible();
}
test.describe("UX", () => {
  test("archive removes one row without another list request or document navigation", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context, 500);
    let navigations = 0;
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) navigations++;
    });
    const lists = f.calls.filter((c) => c.method === "LIST").length;
    await page.keyboard.press("e");
    await expect(page.locator(".message-row")).toHaveCount(29);
    await expect
      .poll(() => f.db.mail[f.account.id].threads[0].labels.includes("INBOX"))
      .toBe(false);
    await expect(page.locator(".message-row.selected")).toContainText(
      "Project update 02",
    );
    expect(f.calls.filter((c) => c.method === "LIST")).toHaveLength(lists);
    expect(navigations).toBe(0);
  });
  test("a failed archive restores the selected row", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context, 250);
    f.options.fail.add("MODIFY");
    await page.keyboard.press("e");
    await expect(page.locator(".message-row")).toHaveCount(29);
    await expect(page.locator(".message-row")).toHaveCount(30);
    await expect(page.locator(".message-row.selected")).toContainText(
      "Project update 01",
    );
    await expect(page.locator("#toasts")).toContainText("Test request failed");
  });
  test("applying a label keeps the reader open and avoids a list reload", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context);
    await page.keyboard.press("Enter");
    await expect(page.locator(".thread-scroll")).toBeVisible();
    const lists = f.calls.filter((c) => c.method === "LIST").length;
    await page.keyboard.press("l");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Projects", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page.locator(".thread-scroll")).toBeVisible();
    expect(f.calls.filter((c) => c.method === "LIST")).toHaveLength(lists);
  });
  test("snooze keeps the inbox visible while reconciling", async ({
    page,
    context,
  }) => {
    await boot(page, context, 250);
    await page.evaluate(() => {
      (window as any).empty = 0;
      (window as any).watch = setInterval(() => {
        if (!document.querySelector(".message-row")) (window as any).empty++;
      }, 16);
    });
    await page.keyboard.press("h");
    await page.getByRole("button", { name: /Tomorrow morning/ }).click();
    await expect(page.locator(".message-row")).toHaveCount(29);
    expect(
      await page.evaluate(() => {
        clearInterval((window as any).watch);
        return (window as any).empty;
      }),
    ).toBe(0);
  });
  test("archive advances an open reader without an empty mail pane", async ({
    page,
    context,
  }) => {
    await boot(page, context, 250);
    await page.keyboard.press("Enter");
    await expect(page.locator(".thread-scroll")).toBeVisible();
    await page.evaluate(() => {
      (window as any).empty = 0;
      (window as any).watch = setInterval(() => {
        if (!document.querySelector(".thread-scroll")) (window as any).empty++;
      }, 16);
    });
    await page.keyboard.press("e");
    await expect(page.locator(".thread-header h1")).toContainText(
      "Project update 02",
    );
    expect(
      await page.evaluate(() => {
        clearInterval((window as any).watch);
        return (window as any).empty;
      }),
    ).toBe(0);
  });
  test("undo restores mail without blanking the list", async ({
    page,
    context,
  }) => {
    await boot(page, context, 200);
    await page.keyboard.press("e");
    await expect(page.locator(".message-row")).toHaveCount(29);
    await expect(page.locator("#toasts")).toContainText("Conversation updated");
    await page.evaluate(() => {
      (window as any).empty = 0;
      (window as any).watch = setInterval(() => {
        if (!document.querySelector(".message-row")) (window as any).empty++;
      }, 16);
    });
    await page.keyboard.press("z");
    await expect(page.locator(".message-row")).toHaveCount(30);
    expect(
      await page.evaluate(() => {
        clearInterval((window as any).watch);
        return (window as any).empty;
      }),
    ).toBe(0);
  });
});
test.describe("Calendar", () => {
  test("create, edit, reload and delete retain the correct event", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context);
    await calendar(page);
    await page.keyboard.press("b");
    await page.getByLabel("Title", { exact: true }).fill("Original meeting");
    await page.getByRole("button", { name: "Save event", exact: true }).click();
    await page
      .locator(".calendar-event")
      .filter({ hasText: "Original meeting" })
      .click();
    await page.getByRole("button", { name: "Edit event", exact: true }).click();
    await page.getByLabel("Title", { exact: true }).fill("Updated meeting");
    await page.getByLabel("Location", { exact: true }).fill("New place");
    await page.getByRole("button", { name: "Save event", exact: true }).click();
    await expect(page.locator(".calendar-event")).toContainText(
      "Updated meeting",
    );
    await page.reload();
    await expect(page.locator(".message-row")).toHaveCount(30);
    await calendar(page);
    await page
      .locator(".calendar-event")
      .filter({ hasText: "Updated meeting" })
      .click();
    await expect(page.locator(".calendar-detail")).toContainText("New place");
    await page
      .getByRole("button", { name: "Delete event", exact: true })
      .click();
    await page
      .getByRole("button", { name: "Delete event", exact: true })
      .click();
    await expect(page.locator(".calendar-event")).toHaveCount(0);
    expect(f.events).toHaveLength(0);
  });
  test("a failed edit keeps the entered values for retry", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context);
    await calendar(page);
    await page.keyboard.press("b");
    await page.getByLabel("Title", { exact: true }).fill("Original");
    await page.getByRole("button", { name: "Save event", exact: true }).click();
    await page.locator(".calendar-event").click();
    await page.getByRole("button", { name: "Edit event", exact: true }).click();
    f.options.fail.add("CALENDAR_UPDATE");
    await page.getByLabel("Title", { exact: true }).fill("Keep this edit");
    await page.getByRole("button", { name: "Save event", exact: true }).click();
    await expect(page.locator(".calendar-form [role=alert]")).toContainText(
      "Test request failed",
    );
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
      "Keep this edit",
    );
  });
  test("closing an unfinished event asks before discarding it", async ({
    page,
    context,
  }) => {
    await boot(page, context);
    await calendar(page);
    await page.keyboard.press("b");
    await page.getByLabel("Title", { exact: true }).fill("Keep me");
    await page
      .getByRole("button", { name: "Close calendar", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toContainText(
      "Discard event changes",
    );
    await page
      .getByRole("button", { name: "Keep editing", exact: true })
      .click();
    await expect(page.getByLabel("Title", { exact: true })).toHaveValue(
      "Keep me",
    );
  });
  test("free times insert into an unsent draft", async ({ page, context }) => {
    const f = await boot(page, context);
    await offer(page);
    await page.locator(".offer-slots button").first().click();
    await page
      .getByRole("button", { name: "Insert times in draft", exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: "Message", exact: true }),
    ).toContainText("I'm available");
    expect(
      f.calls.some(
        (c) => c.method === "QUEUE_SEND" || c.method === "CALENDAR_BOOK",
      ),
    ).toBe(false);
  });
  test("manual booking requires guest confirmation before the write", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context);
    await offer(page);
    await page.locator(".offer-slots button").first().click();
    await page
      .getByRole("button", { name: "Book selected time", exact: true })
      .click();
    await page.getByLabel("Title", { exact: true }).fill("Booked meeting");
    await page
      .getByLabel("Guest email addresses", { exact: true })
      .fill("guest@example.com");
    await expect(
      page.getByRole("button", { name: "Confirm booking", exact: true }),
    ).toBeDisabled();
    await page
      .getByRole("checkbox", {
        name: "Send Calendar invitations to these guests.",
        exact: true,
      })
      .check();
    await page
      .getByRole("button", { name: "Confirm booking", exact: true })
      .click();
    await expect(page.locator(".calendar-event")).toContainText(
      "Booked meeting",
    );
    expect(
      f.calls.find((c) => c.method === "CALENDAR_BOOK")?.args.sendInvitations,
    ).toBe(true);
  });
  test("a booking link is created only on request and can be revoked", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context, 0, true);
    await offer(page);
    await page
      .getByRole("button", { name: "Booking links", exact: true })
      .click();
    expect(f.links).toHaveLength(0);
    await page
      .getByRole("button", { name: "Create booking link", exact: true })
      .click();
    await expect(
      page.getByRole("textbox", { name: "New booking link", exact: true }),
    ).toHaveValue(/\/book\//);
    expect(f.links).toHaveLength(1);
    await page.screenshot({
      path: "evidence/ux-2026-10-17/booking-link-controls.png",
    });
    await page.getByRole("button", { name: "Revoke", exact: true }).click();
    await expect(page.locator(".booking-link-row")).toContainText(
      "Revoked or expired",
    );
  });
});
async function publicLink(page: any, context: any) {
  const f = await boot(page, context, 0, true);
  await offer(page);
  await page
    .getByRole("button", { name: "Booking links", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Create booking link", exact: true })
    .click();
  const url = await page
    .getByRole("textbox", { name: "New booking link", exact: true })
    .inputValue();
  const guest = await context.newPage();
  await guest.goto(url);
  await guest.getByLabel("Date", { exact: true }).fill(nextMonday());
  return { ...f, guest };
}
test.describe("Public and privacy", () => {
  test("a guest selects a free time and explicitly confirms an invitation", async ({
    page,
    context,
  }) => {
    const f = await publicLink(page, context);
    const guest = f.guest;
    await guest.locator(".booking-slots button").first().click();
    await guest.getByLabel("Your name", { exact: true }).fill("Sample Guest");
    await guest
      .getByLabel("Your email", { exact: true })
      .fill("guest@example.com");
    await guest.screenshot({
      path: "evidence/ux-2026-10-17/public-booking.png",
    });
    expect(f.calls.some((c) => c.method === "PUBLIC_BOOK")).toBe(false);
    await guest.getByRole("checkbox").check();
    await guest
      .getByRole("button", { name: "Confirm booking", exact: true })
      .click();
    await expect(
      guest.getByRole("heading", { name: "Meeting booked.", exact: true }),
    ).toBeVisible();
    expect(f.events).toHaveLength(1);
  });
  test("a lost booking response retries the same operation without a duplicate", async ({
    page,
    context,
  }) => {
    const f = await publicLink(page, context),
      guest = f.guest;
    f.options.loseBookingReply = true;
    await guest.locator(".booking-slots button").first().click();
    await guest.getByLabel("Your name", { exact: true }).fill("Sample Guest");
    await guest
      .getByLabel("Your email", { exact: true })
      .fill("guest@example.com");
    await guest.getByRole("checkbox").check();
    await guest
      .getByRole("button", { name: "Confirm booking", exact: true })
      .click();
    await expect(guest.locator(".booking-card [role=alert]")).toContainText(
      "same details",
    );
    await guest
      .getByRole("button", { name: "Confirm booking", exact: true })
      .click();
    await expect(
      guest.getByRole("heading", { name: "Meeting booked.", exact: true }),
    ).toBeVisible();
    expect(f.events).toHaveLength(1);
    const requests = f.calls.filter((c) => c.method === "PUBLIC_BOOK");
    expect(requests).toHaveLength(2);
    expect(requests[0].args.requestId).toBe(requests[1].args.requestId);
  });
  test("a revoked public link shows no availability", async ({
    page,
    context,
  }) => {
    const f = await publicLink(page, context);
    f.links[0].active = false;
    await f.guest.reload();
    await expect(f.guest.locator(".booking-card [role=alert]")).toContainText(
      "no longer available",
    );
    await expect(f.guest.locator(".booking-slots button")).toHaveCount(0);
  });
  test("a fully busy day offers no booking form", async ({ page, context }) => {
    const f = await publicLink(page, context),
      date = nextMonday();
    f.events.push({
      id: "busy",
      summary: "Private event",
      start: { date },
      end: {
        date: new Date(Date.parse(date + "T12:00Z") + 86400000)
          .toISOString()
          .slice(0, 10),
      },
    });
    await f.guest.reload();
    await f.guest.getByLabel("Date", { exact: true }).fill(date);
    await expect(f.guest.locator(".booking-slots")).toContainText(
      "No free times",
    );
    await expect(
      f.guest.getByRole("button", { name: "Confirm booking", exact: true }),
    ).toHaveCount(0);
    await expect(f.guest.locator("body")).not.toContainText("Private event");
  });
  test("disconnect clears local recovery and both open windows, keeping the other account", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context, 0, true, 2),
      other = f.db.accounts[1];
    const second = await context.newPage();
    await second.goto("/preview?transport=server");
    await expect(second.locator(".message-row").first()).toBeVisible();
    await page.evaluate(
      async ({ a, b }) => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open("simplehuman-draft-recovery", 1);
          request.onupgradeneeded = () =>
            request.result.createObjectStore("drafts", { keyPath: "id" });
          request.onsuccess = () => {
            const tx = request.result.transaction("drafts", "readwrite");
            for (const accountId of [a, b])
              tx.objectStore("drafts").put({
                id: JSON.stringify([accountId, "offline"]),
                owner: "test-owner",
                draft: { id: "offline", accountId, body: "Sample recovery" },
                at: Date.now(),
              });
            tx.oncomplete = () => {
              request.result.close();
              resolve();
            };
            tx.onerror = () => reject(tx.error);
          };
        });
      },
      { a: f.account.id, b: other.id },
    );
    await page.locator(".side-brand").click();
    await page
      .locator(".account-option")
      .first()
      .getByRole("button", { name: "Disconnect", exact: true })
      .click();
    await expect(page.getByRole("dialog")).toContainText(
      "Gmail drafts and Calendar events stay as they are",
    );
    await page.getByRole("button", { name: "Disconnect", exact: true }).click();
    await expect(page.locator(".aside-account")).toContainText(other.email);
    await expect(second.locator(".aside-account")).toContainText(other.email);
    const accounts = await page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const r = indexedDB.open("simplehuman-draft-recovery", 1);
          r.onsuccess = () => {
            const tx = r.result.transaction("drafts", "readonly"),
              all = tx.objectStore("drafts").getAll();
            all.onsuccess = () =>
              resolve(all.result.map((x) => x.draft.accountId));
            tx.oncomplete = () => r.result.close();
          };
        }),
    );
    expect(accounts).toEqual([other.id]);
    expect(
      f.calls.some((c) =>
        ["DELETE_DRAFT", "DELETE_GMAIL_DRAFT", "QUEUE_SEND"].includes(c.method),
      ),
    ).toBe(false);
  });
  test("a returning browser drops recovery for removed accounts without erasing another user's entries", async ({
    page,
    context,
  }) => {
    const f = await boot(page, context);
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          const r = indexedDB.open("simplehuman-draft-recovery", 1);
          r.onsuccess = () => {
            const tx = r.result.transaction("drafts", "readwrite");
            for (const owner of ["test-owner", "different-user"])
              tx.objectStore("drafts").put({
                id: owner,
                owner,
                draft: {
                  id: owner,
                  accountId: "removed-account",
                  body: "Sample recovery",
                },
                at: Date.now(),
              });
            tx.oncomplete = () => {
              r.result.close();
              resolve();
            };
          };
        }),
    );
    await page.reload();
    await expect(page.locator(".message-row")).toHaveCount(30);
    const owners = await page.evaluate(
      () =>
        new Promise<string[]>((resolve) => {
          const r = indexedDB.open("simplehuman-draft-recovery", 1);
          r.onsuccess = () => {
            const tx = r.result.transaction("drafts", "readonly"),
              all = tx.objectStore("drafts").getAll();
            all.onsuccess = () => resolve(all.result.map((x) => x.owner));
            tx.oncomplete = () => r.result.close();
          };
        }),
    );
    expect(owners).toEqual(["different-user"]);
  });
});
test("record archive and label interaction", async ({ page, context }) => {
  test.skip(
    !process.env.SIMPLEHUMAN_UX_REPORT,
    "Opt-in before/after recording",
  );
  const fixture = await mailFixture(context, 500);
  await page.goto("/preview?transport=server");
  await expect(page.locator(".message-row")).toHaveCount(30);
  let navigations = 0;
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) navigations++;
  });
  await page.evaluate(() => {
    const list = document.querySelector(".message-list")!;
    (window as any).ux = { blankFrames: 0, samples: 0 };
    const timer = setInterval(() => {
      const data = (window as any).ux;
      data.samples++;
      if (!list.querySelector(".message-row")) data.blankFrames++;
    }, 16);
    (window as any).ux.timer = timer;
  });
  await page.waitForTimeout(1200);
  await page.keyboard.press("e");
  await expect(page.locator(".message-row")).toHaveCount(29);
  await page.waitForTimeout(1200);
  await page.keyboard.press("l");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Projects", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".message-row")).toHaveCount(29);
  await page.waitForTimeout(1200);
  const metrics = await page.evaluate(() => {
    const data = (window as any).ux;
    clearInterval(data.timer);
    return { blankFrames: data.blankFrames, samples: data.samples };
  });
  const name = process.env.SIMPLEHUMAN_UX_REPORT!;
  await fs.mkdir("evidence/ux-2026-10-17", { recursive: true });
  await fs.writeFile(
    `evidence/ux-2026-10-17/${name}-metrics.json`,
    JSON.stringify(
      { ...metrics, navigations, latencyMs: 500, googleRequests: 0 },
      null,
      2,
    ),
  );
  expect(
    fixture.calls.some((c) => c.method === "AI" || c.method === "QUEUE_SEND"),
  ).toBe(false);
  if (name === "after") expect(metrics.blankFrames).toBe(0);
  expect(navigations).toBe(0);
  const video = page.video();
  await context.close();
  await video?.saveAs(`evidence/ux-2026-10-17/${name}.webm`);
});
