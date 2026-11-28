export type Provider = "gmail" | "calendar" | "oauth";
export function requestCost(url: string, method = "GET") {
  const u = new URL(url),
    p = u.pathname,
    full = ["full", "raw", "html"].includes(
      u.searchParams.get("format") || "full",
    );
  if (!p.includes("/gmail/")) return 1;
  if (/\/send$/.test(p)) return 100;
  if (/\/attachments\//.test(p)) return 20;
  if (/\/threads\/[^/]+$/.test(p) && method === "GET") return full ? 120 : 40;
  if (/\/messages\/[^/]+$/.test(p) && method === "GET") return full ? 60 : 20;
  if (/\/drafts\/[^/]+$/.test(p) && method === "GET") return full ? 60 : 20;
  if (/\/profile$/.test(p) || (/\/labels$/.test(p) && method === "GET"))
    return 1;
  if (/\/history$/.test(p)) return 2;
  if (/\/trash$/.test(p)) return 20;
  if (/\/untrash$/.test(p) || /\/modify$/.test(p)) return 10;
  if (/\/drafts$/.test(p)) return method === "GET" ? 5 : 10;
  if (/\/drafts\//.test(p)) return method === "PUT" ? 15 : 10;
  if (/\/messages$/.test(p)) return 5;
  return 10;
}
export async function rateDetails(response: Response, now = Date.now()) {
  if (![403, 429, 503].includes(response.status)) return null;
  const body = await response
    .clone()
    .json()
    .catch(() => ({}));
  const reasons = (body.error?.errors || [])
    .map((e: any) => e.reason || "")
    .join(" ");
  if (
    response.status !== 429 &&
    !/rate.?limit|dailyLimit|quota|usageLimits/i.test(
      reasons + " " + (body.error?.message || ""),
    )
  )
    return null;
  const header = response.headers.get("retry-after");
  const retryAt = header
    ? /^\d+(\.\d+)?$/.test(header)
      ? now + Number(header) * 1000
      : Date.parse(header)
    : 0;
  return {
    ...(/dailyLimitExceeded|^quotaExceeded$/.test(reasons)
      ? { project: true }
      : {}),
    retryAt: Number.isFinite(retryAt) ? retryAt : 0,
    daily: /dailyLimitExceeded|daily limit|Mail sending/i.test(
      reasons + " " + (body.error?.message || ""),
    ),
  };
}
export function providerError(
  provider: string,
  retryAt: number,
  code = "PROVIDER_RATE_LIMIT",
) {
  return {
    code,
    provider,
    retryAt,
    message: `${provider === "gmail" ? "Gmail" : provider === "calendar" ? "Calendar" : "Google"} is busy. Your saved work is safe. Try again after ${new Date(retryAt).toISOString().slice(11, 19)} UTC.`,
  };
}
