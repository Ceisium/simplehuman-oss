"use client";
import { useState, useEffect } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { MailController, Snapshot } from "./controller";
import {
  defaultAvailability,
  type AvailabilityRules,
  type TimeSlot,
} from "../../core/availability";
const zone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
export function BookingPanel({
  model,
  s,
}: {
  model: MailController;
  s: Snapshot;
}) {
  const [date, setDate] = useState(s.calendar!.date),
    [rules, setRules] = useState<AvailabilityRules>({
      ...defaultAvailability,
      timeZone: zone(),
    }),
    [slots, setSlots] = useState<TimeSlot[]>([]),
    [selected, setSelected] = useState<TimeSlot[]>([]),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [linksMode, setLinksMode] = useState(false),
    [links, setLinks] = useState<any[]>([]),
    [newUrl, setNewUrl] = useState("");
  const [checkedKey, setCheckedKey] = useState("");
  const inputKey = JSON.stringify({ date, rules });
  const shownSlots = checkedKey === inputKey ? slots : [];
  const accountId = model.account?.id;
  const time = (value: string) =>
    new Date(value).toLocaleTimeString(undefined, {
      timeZone: rules.timeZone,
      hour: "2-digit",
      minute: "2-digit",
    });
  async function check() {
    setBusy(true);
    setError("");
    setSelected([]);
    setSlots([]);
    try {
      const result = await model.call("CALENDAR_AVAILABILITY", { date, rules });
      if (model.account?.id === accountId) {
        setSlots(result.slots);
        setCheckedKey(inputKey);
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function loadLinks() {
    try {
      setLinks(await model.call("BOOKING_LIST"));
    } catch (e) {
      setError((e as Error).message);
    }
  }
  useEffect(() => {
    if (linksMode && !model.account?.demo) void loadLinks();
  }, [linksMode, accountId]);
  function insert(text: string) {
    const draft = model.snapshot.draft;
    if (draft)
      window.dispatchEvent(
        new CustomEvent("simplehuman:snippet", {
          detail: { id: draft.id, text },
        }),
      );
    else
      model.compose({
        body: text,
        html: `<p>${text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\n/g, "<br>")}</p>`,
      });
    model.toast("Inserted in draft.");
  }
  async function createLink(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const values = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const result = await model.call("BOOKING_CREATE", {
        ...values,
        rules,
        days: Number(values.days),
      });
      setNewUrl(result.url);
      await loadLinks();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="booking-panel">
      <div className="booking-mode">
        <button aria-pressed={!linksMode} onClick={() => setLinksMode(false)}>
          Offer times
        </button>
        <button aria-pressed={linksMode} onClick={() => setLinksMode(true)}>
          Booking links
        </button>
        <button
          aria-label="Close availability"
          onClick={() =>
            model.patch({
              calendar: { ...model.snapshot.calendar!, booking: false },
            })
          }
        >
          ×
        </button>
      </div>
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="offer-duration">Duration</FieldLabel>
          <select
            id="offer-duration"
            value={rules.duration}
            onChange={(e) => {
              setRules({ ...rules, duration: Number(e.target.value) });
              setSlots([]);
              setSelected([]);
            }}
          >
            {[15, 30, 45, 60, 90, 120].map((n) => (
              <option key={n} value={n}>
                {n} minutes
              </option>
            ))}
          </select>
        </Field>
        <Field>
          <FieldLabel htmlFor="offer-zone">Time zone</FieldLabel>
          <Input
            id="offer-zone"
            value={rules.timeZone}
            onChange={(e) => {
              setRules({ ...rules, timeZone: e.target.value });
              setSlots([]);
              setSelected([]);
            }}
          />
        </Field>
        <div className="booking-hours">
          <Field>
            <FieldLabel htmlFor="offer-start">From</FieldLabel>
            <input
              id="offer-start"
              type="time"
              value={`${String(Math.floor(rules.dayStart / 60)).padStart(2, "0")}:${String(rules.dayStart % 60).padStart(2, "0")}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(":").map(Number);
                setRules({ ...rules, dayStart: h * 60 + m });
                setSlots([]);
                setSelected([]);
              }}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor="offer-end">To</FieldLabel>
            <input
              id="offer-end"
              type="time"
              value={`${String(Math.floor(rules.dayEnd / 60)).padStart(2, "0")}:${String(rules.dayEnd % 60).padStart(2, "0")}`}
              onChange={(e) => {
                const [h, m] = e.target.value.split(":").map(Number);
                setRules({ ...rules, dayEnd: h * 60 + m });
                setSlots([]);
                setSelected([]);
              }}
            />
          </Field>
        </div>
        <fieldset className="booking-weekdays">
          <legend>Days</legend>
          {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((day, n) => (
            <label key={day}>
              <input
                type="checkbox"
                checked={rules.weekdays.includes(n)}
                onChange={(e) => {
                  setRules({
                    ...rules,
                    weekdays: e.target.checked
                      ? [...rules.weekdays, n]
                      : rules.weekdays.filter((x) => x !== n),
                  });
                  setSlots([]);
                  setSelected([]);
                }}
              />
              {day}
            </label>
          ))}
        </fieldset>
        {linksMode ? (
          <>
            <Field>
              <FieldLabel htmlFor="booking-notice">Minimum notice</FieldLabel>
              <select
                id="booking-notice"
                value={rules.notice}
                onChange={(e) =>
                  setRules({ ...rules, notice: Number(e.target.value) })
                }
              >
                {[0, 30, 60, 120, 1440].map((n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "None" : n >= 1440 ? "1 day" : `${n} minutes`}
                  </option>
                ))}
              </select>
            </Field>
            <Field>
              <FieldLabel htmlFor="booking-buffer">
                Buffer between meetings
              </FieldLabel>
              <select
                id="booking-buffer"
                value={rules.buffer}
                onChange={(e) =>
                  setRules({ ...rules, buffer: Number(e.target.value) })
                }
              >
                {[0, 15, 30, 60].map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </select>
            </Field>
            <form aria-label="Create booking link" onSubmit={createLink}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="link-title">Meeting title</FieldLabel>
                  <Input
                    id="link-title"
                    name="title"
                    defaultValue="Let's meet"
                    required
                    maxLength={100}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="link-host">Your public name</FieldLabel>
                  <Input
                    id="link-host"
                    name="host"
                    defaultValue={model.account?.name}
                    required
                    maxLength={80}
                  />
                </Field>
                <Field>
                  <FieldLabel htmlFor="link-location">
                    Location or meeting link
                  </FieldLabel>
                  <Input id="link-location" name="location" maxLength={1000} />
                </Field>
                <Field>
                  <FieldLabel htmlFor="link-days">Link expires in</FieldLabel>
                  <select id="link-days" name="days" defaultValue="30">
                    <option value="7">7 days</option>
                    <option value="30">30 days</option>
                    <option value="90">90 days</option>
                  </select>
                </Field>
                <p>
                  Anyone with this link can see free times and book. Existing
                  event details stay private.
                </p>
                <Button type="submit" disabled={busy || model.account?.demo}>
                  {busy ? "Creating…" : "Create booking link"}
                </Button>
                {model.account?.demo && (
                  <p>Use a connected account to create a booking link.</p>
                )}
              </FieldGroup>
            </form>
            {newUrl && (
              <div className="new-booking-link">
                <Input aria-label="New booking link" readOnly value={newUrl} />
                <Button
                  variant="outline"
                  onClick={() => void navigator.clipboard.writeText(newUrl)}
                >
                  Copy link
                </Button>
                <Button variant="ghost" onClick={() => insert(newUrl)}>
                  Insert in draft
                </Button>
                <p>Copy this link before closing this panel.</p>
              </div>
            )}
            {links.map((link) => (
              <div className="booking-link-row" key={link.id}>
                <span>
                  {link.title}
                  <small>
                    {link.active
                      ? `Expires ${new Date(link.expiresAt).toLocaleDateString()}`
                      : "Revoked or expired"}
                  </small>
                </span>
                {link.active && (
                  <button
                    onClick={() =>
                      void model.run(async () => {
                        await model.call("BOOKING_REVOKE", { id: link.id });
                        await loadLinks();
                      })
                    }
                  >
                    Revoke
                  </button>
                )}
              </div>
            ))}
          </>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="offer-date">Date</FieldLabel>
              <Input
                id="offer-date"
                type="date"
                value={date}
                onChange={(e) => {
                  setDate(e.target.value);
                  setSlots([]);
                  setSelected([]);
                }}
              />
            </Field>
            <Button disabled={busy} onClick={() => void check()}>
              {busy ? "Checking…" : "Check availability"}
            </Button>
            <div className="offer-slots">
              {shownSlots.map((slot) => (
                <button
                  key={slot.start}
                  aria-pressed={selected.some((s) => s.start === slot.start)}
                  onClick={() =>
                    setSelected(
                      selected.some((s) => s.start === slot.start)
                        ? selected.filter((s) => s.start !== slot.start)
                        : [...selected, slot],
                    )
                  }
                >
                  {time(slot.start)}–{time(slot.end)}
                </button>
              ))}
            </div>
            {!busy && !error && !shownSlots.length && (
              <p>
                {checkedKey === inputKey
                  ? "No free times on this date. Try another date or working hours."
                  : "Choose a date and check for free times."}
              </p>
            )}
            <Button
              disabled={!selected.length}
              onClick={() =>
                insert(
                  `I'm available on ${date} (${rules.timeZone}):\n${selected.map((s) => `${time(s.start)}–${time(s.end)}`).join("\n")}`,
                )
              }
            >
              Insert times in draft
            </Button>
            <Button
              variant="outline"
              disabled={selected.length !== 1}
              onClick={() => {
                const slot = selected[0];
                model.calendarCompose(
                  new Date(slot.start)
                    .toLocaleString("sv-SE")
                    .replace(" ", "T")
                    .slice(0, 16),
                );
                model.patch({
                  calendar: {
                    ...model.snapshot.calendar!,
                    booking: false,
                    date: model.snapshot.calendar!.edit!.start.slice(0, 10),
                    edit: {
                      ...model.snapshot.calendar!.edit!,
                      start: new Date(
                        Date.parse(slot.start) -
                          new Date(slot.start).getTimezoneOffset() * 60000,
                      )
                        .toISOString()
                        .slice(0, 16),
                      end: new Date(
                        Date.parse(slot.end) -
                          new Date(slot.end).getTimezoneOffset() * 60000,
                      )
                        .toISOString()
                        .slice(0, 16),
                      kind: "booking",
                      rules,
                      date,
                    },
                  },
                });
              }}
            >
              Book selected time
            </Button>
          </>
        )}
      </FieldGroup>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
