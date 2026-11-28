import { validDay } from "./availability";
export const CALENDAR_SCOPE =
  "https://www.googleapis.com/auth/calendar.events.owned";
export type CalendarEvent = {
  id: string;
  summary: string;
  description?: string;
  location?: string;
  start: { dateTime?: string; date?: string; timeZone?: string };
  end: { dateTime?: string; date?: string; timeZone?: string };
  htmlLink?: string;
  recurringEventId?: string;
  etag?: string;
  editable?: boolean;
  guestCount?: number;
  transparency?: string;
};
export function calendarEvent(value: any): CalendarEvent {
  return {
    id: String(value.id),
    summary: value.summary || "Untitled event",
    description: value.description || "",
    location: value.location || "",
    start: value.start,
    end: value.end,
    ...(value.etag ? { etag: value.etag } : {}),
    editable:
      value.organizer?.self !== false &&
      (!value.eventType || value.eventType === "default"),
    guestCount: (value.attendees || []).filter((a: any) => !a.self).length,
    transparency: value.transparency || "opaque",
    ...(value.htmlLink ? { htmlLink: value.htmlLink } : {}),
    ...(value.recurringEventId
      ? { recurringEventId: value.recurringEventId }
      : {}),
  };
}
export function eventInput(value: any, update = false) {
  if (
    !value ||
    !(update ? /^[a-zA-Z0-9_-]{1,256}$/ : /^[a-f0-9]{32}$/).test(value.id) ||
    typeof value.summary !== "string" ||
    !value.summary.trim() ||
    value.summary.length > 500 ||
    typeof value.start !== "string" ||
    typeof value.end !== "string"
  )
    throw new Error("Add an event title and valid dates.");
  const allDay = value.allDay === true;
  if (allDay && ![value.start, value.end].every(validDay))
    throw new Error("Choose valid all-day dates.");
  const start = Date.parse(value.start),
    end = Date.parse(value.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw new Error("The event must end after it starts.");
  return {
    id: value.id,
    summary: value.summary.trim(),
    description: String(value.description || "").slice(0, 10000),
    location: String(value.location || "").slice(0, 1000),
    start: allDay
      ? { date: value.start }
      : { dateTime: new Date(start).toISOString() },
    end: allDay
      ? { date: value.end }
      : { dateTime: new Date(end).toISOString() },
    // No attendees or invitations. Notifications are also disabled in the API.
    guestsCanInviteOthers: false,
    reminders: { useDefault: false },
  };
}
