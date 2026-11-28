import type { CalendarEvent } from "../../core/calendar";
export function timedEvents(events: CalendarEvent[], day: Date) {
  const start = +day,
    end = +new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
  const rows = events
    .filter(
      (e) =>
        e.start.dateTime &&
        Date.parse(e.start.dateTime) < end &&
        Date.parse(e.end.dateTime!) > start,
    )
    .map((event) => {
      const a = new Date(event.start.dateTime!),
        b = new Date(event.end.dateTime!);
      return {
        event,
        from: +a < start ? 0 : a.getHours() * 60 + a.getMinutes(),
        to: +b >= end ? 1440 : b.getHours() * 60 + b.getMinutes(),
        column: 0,
        columns: 1,
      };
    })
    .sort((a, b) => a.from - b.from || a.to - b.to);
  let group: typeof rows = [],
    ends: number[] = [],
    until = 0;
  const finish = () => {
    for (const row of group) row.columns = ends.length;
    group = [];
    ends = [];
  };
  for (const row of rows) {
    if (group.length && row.from >= until) finish();
    let col = ends.findIndex((end) => end <= row.from);
    if (col < 0) col = ends.length;
    row.column = col;
    ends[col] = row.to;
    group.push(row);
    until = Math.max(...ends);
  }
  finish();
  return rows;
}
