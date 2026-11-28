export type TimeSlot = { start: string; end: string };
export type AvailabilityRules = {
  timeZone: string;
  duration: number;
  dayStart: number;
  dayEnd: number;
  weekdays: number[];
  buffer: number;
  notice: number;
  daysAhead: number;
};
export const defaultAvailability: AvailabilityRules = {
  timeZone: "UTC",
  duration: 30,
  dayStart: 9 * 60,
  dayEnd: 17 * 60,
  weekdays: [1, 2, 3, 4, 5],
  buffer: 0,
  notice: 120,
  daysAhead: 30,
};
export function availabilityRules(value: any): AvailabilityRules {
  const r = { ...defaultAvailability, ...value };
  if (
    [r.duration, r.dayStart, r.dayEnd, r.buffer, r.notice, r.daysAhead].some(
      (n) =>
        typeof n !== "number" || !Number.isFinite(n) || !Number.isInteger(n),
    )
  )
    throw Error("Choose valid booking hours.");
  try {
    new Intl.DateTimeFormat("en", { timeZone: r.timeZone }).format();
  } catch {
    throw Error("Choose a valid time zone.");
  }
  if (
    ![15, 30, 45, 60, 90, 120].includes(r.duration) ||
    !Number.isInteger(r.dayStart) ||
    !Number.isInteger(r.dayEnd) ||
    r.dayStart < 0 ||
    r.dayEnd > 1440 ||
    r.dayEnd <= r.dayStart ||
    r.buffer < 0 ||
    r.buffer > 120 ||
    r.notice < 0 ||
    r.notice > 10080 ||
    r.daysAhead < 1 ||
    r.daysAhead > 60 ||
    !Array.isArray(r.weekdays) ||
    !r.weekdays.length ||
    r.weekdays.some((d: any) => !Number.isInteger(d) || d < 0 || d > 6)
  )
    throw Error("Choose valid booking hours.");
  return {
    timeZone: r.timeZone,
    duration: r.duration,
    dayStart: r.dayStart,
    dayEnd: r.dayEnd,
    weekdays: [...new Set<number>(r.weekdays)],
    buffer: r.buffer,
    notice: r.notice,
    daysAhead: r.daysAhead,
  };
}
export function zonedDay(time: number, timeZone: string) {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(time);
  const get = (type: string) => p.find((x) => x.type === type)!.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}
export function zonedTime(day: string, minute: number, timeZone: string) {
  if (
    !validDay(day) ||
    !Number.isInteger(minute) ||
    minute < 0 ||
    minute > 1440
  )
    throw Error("Choose a valid date.");
  const base = Date.parse(day + "T00:00:00Z") + minute * 60000;
  let result = base;
  for (let i = 0; i < 3; i++) {
    const p = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(result);
    const get = (type: string) => p.find((x) => x.type === type)!.value;
    const represented = Date.parse(
      `${get("year")}-${get("month")}-${get("day")}T${get("hour")}:${get("minute")}:${get("second")}Z`,
    );
    const delta = base - represented;
    if (!delta) break;
    result += delta;
  }
  return result;
}
export function validDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = Date.parse(day + "T00:00:00Z");
  return (
    Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === day
  );
}
export function eventBusy(
  event: any,
  timeZone: string,
): [number, number] | null {
  if (
    event.status === "cancelled" ||
    event.transparency === "transparent" ||
    event.attendees?.some((a: any) => a.self && a.responseStatus === "declined")
  )
    return null;
  const start = event.start?.dateTime
    ? Date.parse(event.start.dateTime)
    : event.start?.date
      ? zonedTime(event.start.date, 0, timeZone)
      : NaN;
  const end = event.end?.dateTime
    ? Date.parse(event.end.dateTime)
    : event.end?.date
      ? zonedTime(event.end.date, 0, timeZone)
      : NaN;
  return Number.isFinite(start) && Number.isFinite(end) && end > start
    ? [start, end]
    : null;
}
export function availableSlots(
  day: string,
  rules: AvailabilityRules,
  events: any[],
  now = Date.now(),
): TimeSlot[] {
  const midnight = zonedTime(day, 0, rules.timeZone);
  if (zonedDay(midnight, rules.timeZone) !== day) return [];
  const weekday = new Date(day + "T12:00Z").getUTCDay();
  if (
    !rules.weekdays.includes(weekday) ||
    midnight > now + rules.daysAhead * 86400000
  )
    return [];
  const busy = events
    .map((e) => eventBusy(e, rules.timeZone))
    .filter((e): e is [number, number] => !!e);
  const result: TimeSlot[] = [];
  for (
    let minute = rules.dayStart;
    minute + rules.duration <= rules.dayEnd;
    minute += 15
  ) {
    const start = zonedTime(day, minute, rules.timeZone),
      end = start + rules.duration * 60000;
    // A spring clock change can make a local time nonexistent.
    const clock = new Intl.DateTimeFormat("en-GB", {
      timeZone: rules.timeZone,
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(start);
    if (
      zonedDay(start, rules.timeZone) !== day ||
      clock !==
        `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`
    )
      continue;
    if (
      start < now + rules.notice * 60000 ||
      end > zonedTime(day, rules.dayEnd, rules.timeZone)
    )
      continue;
    const pad = rules.buffer * 60000;
    if (busy.some(([a, b]) => start - pad < b && end + pad > a)) continue;
    result.push({
      start: new Date(start).toISOString(),
      end: new Date(end).toISOString(),
    });
  }
  return result;
}
