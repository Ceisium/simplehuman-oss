import { describe, it, expect } from "vitest";
import { requestCost, rateDetails } from "../src/core/provider-policy";
describe("provider rate policy", () => {
  it("charges full reads and metadata reads at the current Gmail costs", () => {
    expect(
      requestCost(
        "https://gmail.googleapis.com/gmail/v1/users/me/threads/a?format=full",
      ),
    ).toBe(120);
    expect(
      requestCost(
        "https://gmail.googleapis.com/gmail/v1/users/me/threads/a?format=metadata",
      ),
    ).toBe(40);
    expect(
      requestCost(
        "https://gmail.googleapis.com/gmail/v1/users/me/threads/a/modify?fields=id",
        "POST",
      ),
    ).toBe(10);
    expect(
      requestCost(
        "https://gmail.googleapis.com/gmail/v1/users/me/messages/send",
        "POST",
      ),
    ).toBe(100);
  });
  it("honors numeric Retry-After", async () => {
    expect(
      (
        await rateDetails(
          Response.json({}, { status: 429, headers: { "Retry-After": "120" } }),
          1000,
        )
      )?.retryAt,
    ).toBe(121000);
  });
  it("honors date Retry-After", async () => {
    expect(
      (
        await rateDetails(
          Response.json(
            {},
            {
              status: 429,
              headers: { "Retry-After": "Sun, 18 Oct 2026 12:00:00 GMT" },
            },
          ),
        )
      )?.retryAt,
    ).toBe(Date.parse("2026-10-18T12:00:00Z"));
  });
  it("recognizes Calendar 403 rate reasons without treating permission errors as quota", async () => {
    expect(
      await rateDetails(
        Response.json(
          { error: { errors: [{ reason: "userRateLimitExceeded" }] } },
          { status: 403 },
        ),
      ),
    ).not.toBeNull();
    expect(
      await rateDetails(
        Response.json(
          { error: { errors: [{ reason: "forbidden" }] } },
          { status: 403 },
        ),
      ),
    ).toBeNull();
  });
  it("marks daily limits for a longer pause without retaining provider details", async () => {
    expect(
      await rateDetails(
        Response.json(
          { error: { errors: [{ reason: "dailyLimitExceeded" }] } },
          { status: 403 },
        ),
      ),
    ).toEqual({ retryAt: 0, daily: true, project: true });
  });
  it("ignores invalid retry headers and ordinary server failures", async () => {
    expect(
      await rateDetails(
        Response.json({}, { status: 429, headers: { "Retry-After": "bad" } }),
      ),
    ).toEqual({ retryAt: 0, daily: false });
    expect(await rateDetails(Response.json({}, { status: 503 }))).toBeNull();
  });
});
