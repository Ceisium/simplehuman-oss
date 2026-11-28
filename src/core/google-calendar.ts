export async function calendarFetch(
  token: string,
  path: string,
  init?: RequestInit,
  fetcher: typeof fetch = fetch,
) {
  const response = await fetcher(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events${path}`,
    {
      ...init,
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        ...init?.headers,
      },
      signal: AbortSignal.timeout(15000),
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = Error(
      response.status === 412
        ? "This event changed. Reload Calendar before editing."
        : response.status === 401
          ? "Reconnect this Calendar account."
          : "Google could not complete this Calendar request.",
    ) as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  return data;
}
export async function calendarEvents(
  token: string,
  start: string,
  end: string,
  fetcher: typeof fetch = fetch,
) {
  if (
    !Number.isFinite(Date.parse(start)) ||
    !Number.isFinite(Date.parse(end)) ||
    Date.parse(end) <= Date.parse(start) ||
    Date.parse(end) - Date.parse(start) > 32 * 86400000
  )
    throw Error("Choose a calendar range of up to 31 days.");
  const events: any[] = [];
  let page = "",
    pages = 0;
  do {
    const query = new URLSearchParams({
      timeMin: start,
      timeMax: end,
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
      ...(page ? { pageToken: page } : {}),
    });
    const result = await calendarFetch(token, `?${query}`, undefined, fetcher);
    events.push(
      ...(result.items || []).filter((e: any) => e.status !== "cancelled"),
    );
    page = result.nextPageToken || "";
    if (events.length > 5000 || ++pages > 20)
      throw Error("Choose a shorter calendar range.");
  } while (page);
  return events;
}
