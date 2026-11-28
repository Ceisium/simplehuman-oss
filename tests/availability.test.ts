import { it, expect } from "vitest";
import {
  availabilityRules,
  availableSlots,
  zonedTime,
  eventBusy,
} from "../src/core/availability";
const rules = availabilityRules({ timeZone: "Asia/Kolkata", notice: 0 });
const now = Date.parse("2026-10-17T00:00Z");
it("converts host working hours to UTC without changing the local date", () => {
  expect(
    new Date(zonedTime("2026-10-19", 9 * 60, "Asia/Kolkata")).toISOString(),
  ).toBe("2026-10-19T03:30:00.000Z");
  const slots = availableSlots("2026-10-19", rules, [], now);
  expect(slots[0]).toEqual({
    start: "2026-10-19T03:30:00.000Z",
    end: "2026-10-19T04:00:00.000Z",
  });
});
it("uses the date's daylight saving offset", () => {
  expect(
    new Date(zonedTime("2026-03-07", 9 * 60, "America/New_York")).toISOString(),
  ).toContain("14:00:00");
  expect(
    new Date(zonedTime("2026-03-09", 9 * 60, "America/New_York")).toISOString(),
  ).toContain("13:00:00");
  const slots = availableSlots(
    "2026-03-08",
    availabilityRules({
      timeZone: "America/New_York",
      notice: 0,
      weekdays: [0],
      dayStart: 60,
      dayEnd: 240,
      duration: 15,
    }),
    [],
    Date.parse("2026-03-07T00:00Z"),
  );
  expect(new Set(slots.map((s) => s.start)).size).toBe(slots.length);
  expect(slots).toHaveLength(8);
});
it("excludes overlapping busy events and buffers", () => {
  const event = {
    start: { dateTime: "2026-10-19T04:00:00Z" },
    end: { dateTime: "2026-10-19T05:00:00Z" },
  };
  const slots = availableSlots(
    "2026-10-19",
    { ...rules, buffer: 15 },
    [event],
    now,
  );
  expect(slots.some((s) => s.start === "2026-10-19T03:30:00.000Z")).toBe(false);
  expect(slots.some((s) => s.start === "2026-10-19T05:15:00.000Z")).toBe(true);
});
it("all-day events block that host day; transparent, cancelled and declined events do not", () => {
  const event = { start: { date: "2026-10-19" }, end: { date: "2026-10-20" } };
  expect(availableSlots("2026-10-19", rules, [event], now)).toHaveLength(0);
  for (const extra of [
    { transparency: "transparent" },
    { status: "cancelled" },
    { attendees: [{ self: true, responseStatus: "declined" }] },
  ])
    expect(eventBusy({ ...event, ...extra }, rules.timeZone)).toBeNull();
});
it("enforces weekdays, notice and the future window", () => {
  expect(availableSlots("2026-10-18", rules, [], now)).toHaveLength(0);
  expect(availableSlots("2026-12-19", rules, [], now)).toHaveLength(0);
  const slots = availableSlots(
    "2026-10-19",
    { ...rules, notice: 60 },
    [],
    Date.parse("2026-10-19T03:30Z"),
  );
  expect(slots[0].start).toBe("2026-10-19T04:30:00.000Z");
});
it("rejects bad time zones, nonnumeric values and invalid working hours", () => {
  for (const value of [
    { timeZone: "invalid" },
    { dayStart: 1200, dayEnd: 600 },
    { duration: 5 },
    { notice: NaN },
    { buffer: "15" },
    { weekdays: [] },
  ])
    expect(() => availabilityRules(value)).toThrow();
  expect(() => zonedTime("2026-02-31", 0, "UTC")).toThrow("valid date");
});
