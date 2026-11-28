import { calendarEvent, eventInput } from "../../core/calendar";
export function demoCalendar(method: string, args: Record<string, any>) {
  const key = `simplehuman-preview-calendar:${args.accountId}`;
  const events = JSON.parse(localStorage.getItem(key) || "[]");
  if (method === "CALENDAR_LIST")
    return {
      connected: true,
      events: events.filter(
        (e: any) =>
          Date.parse(e.start.dateTime || e.start.date) < Date.parse(args.end) &&
          Date.parse(e.end.dateTime || e.end.date) > Date.parse(args.start),
      ),
    };
  if (method === "CALENDAR_CREATE") {
    const value = eventInput(args.event),
      old = events.find((e: any) => e.id === value.id);
    if (old) return old;
    const event = calendarEvent(value);
    events.push(event);
    localStorage.setItem(key, JSON.stringify(events));
    return event;
  }
  throw new Error("Unknown calendar action.");
}
