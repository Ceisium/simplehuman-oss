import { afterEach, expect, it, vi } from "vitest";
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});
it("keeps draft versions and identical attachment bytes separate across mailboxes", async () => {
  vi.stubGlobal("location", { pathname: "/mail", assign: vi.fn() });
  const seen: any[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const request = JSON.parse(String(init.body));
      seen.push(request);
      const d = request.args.draft;
      return Response.json({
        ok: true,
        data:
          request.method === "SAVE_DRAFT"
            ? {
                ...d,
                version: d.accountId === "connection-a" ? 7 : 2,
                attachments: [
                  {
                    storageId: `file-${d.accountId}`,
                    filename: "same.txt",
                    mimeType: "text/plain",
                    size: 4,
                  },
                ],
              }
            : {},
      });
    }),
  );
  const { rpc } = await import("../src/ui/mail/client");
  const draft = (accountId: string) => ({
    id: "same-draft-id",
    accountId,
    to: "recipient@example.com",
    cc: "",
    bcc: "",
    subject: "Test",
    body: "Test",
    attachments: [
      {
        filename: "same.txt",
        mimeType: "text/plain",
        size: 4,
        data: "dGVzdA==",
      },
    ],
  });
  await rpc("SAVE_DRAFT", {
    accountId: "connection-a",
    draft: draft("connection-a"),
  });
  await rpc("SAVE_DRAFT", {
    accountId: "connection-b",
    draft: draft("connection-b"),
  });
  expect(seen[1].args.draft.version).toBeUndefined();
  expect(seen[1].args.draft.attachments[0].data).toBe("dGVzdA==");
  expect(seen[1].args.draft.attachments[0].storageId).toBeUndefined();
  await rpc("QUEUE_SEND", {
    accountId: "connection-a",
    draft: draft("connection-a"),
  });
  await rpc("QUEUE_SEND", {
    accountId: "connection-b",
    draft: draft("connection-b"),
  });
  expect(seen[2].args.draft.version).toBe(7);
  expect(seen[2].args.draft.attachments[0].storageId).toBe("file-connection-a");
  expect(seen[3].args.draft.version).toBe(2);
  expect(seen[3].args.draft.attachments[0].storageId).toBe("file-connection-b");
});
