"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, X, Plus } from "@phosphor-icons/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import type { MailController, Snapshot } from "./controller";
import type { CalendarEvent } from "../../core/calendar";
import { timedEvents } from "./calendar-layout";
import { BookingPanel } from "./booking-panel";
import type { AvailabilityRules } from "../../core/availability";
export const dayKey = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
export function calendarRange(date: string, mode: "day" | "week") {
  const start = new Date(`${date}T00:00:00`);
  if (mode === "week")
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
  const end = new Date(start);
  end.setDate(end.getDate() + (mode === "week" ? 7 : 1));
  return { start, end };
}
export type CalendarState = {
  date: string;
  mode: "day" | "week";
  events: CalendarEvent[];
  loading: boolean;
  connected: boolean;
  error: string;
  booking?: boolean;
  edit?: {
    id: string;
    start: string;
    end: string;
    event?: CalendarEvent;
    kind?: "booking";
    rules?: AvailabilityRules;
    date?: string;
  };
};
const stamp = (d: Date) =>
  `${dayKey(d)}T${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
export function CalendarPanel({
  model,
  s,
}: {
  model: MailController;
  s: Snapshot;
}) {
  const c = s.calendar!,
    pane = useRef<HTMLDivElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  useEffect(() => {
    if (c.connected) pane.current?.scrollTo({ top: 7 * 52 });
  }, [c.connected]);
  const { start } = calendarRange(c.date, c.mode);
  const days = Array.from({ length: c.mode === "week" ? 7 : 1 }, (_, i) => {
    const d = new Date(start);
    d.setDate(d.getDate() + i);
    return d;
  });
  const run = (fn: () => unknown) => () => void model.run(fn);
  return (
    <aside
      className={`calendar-panel calendar-mode-${c.mode}`}
      data-focus-zone="calendar"
      aria-label="Calendar"
    >
      <header>
        <h2 ref={heading} tabIndex={-1}>
          {new Date(`${c.date}T12:00`).toLocaleDateString(undefined, {
            month: "short",
            day: "numeric",
            year: "numeric",
          })}
        </h2>
        <button
          aria-label="Previous calendar period"
          onClick={run(() => model.calendarMove(-1))}
        >
          <ArrowLeft />
        </button>
        <button
          aria-label="Next calendar period"
          onClick={run(() => model.calendarMove(1))}
        >
          <ArrowRight />
        </button>
        <button
          aria-label="Close calendar"
          onClick={() => model.closeCalendar()}
        >
          <X />
        </button>
      </header>
      <div className="calendar-toolbar">
        <button onClick={run(() => model.openCalendar(dayKey(new Date())))}>
          Today
        </button>
        <button
          aria-pressed={c.mode === "day"}
          onClick={run(() => model.openCalendar(c.date, "day"))}
        >
          Day
        </button>
        <button
          aria-pressed={c.mode === "week"}
          onClick={run(() => model.openCalendar(c.date, "week"))}
        >
          Week
        </button>
        <button onClick={() => model.calendarCompose()}>
          <Plus /> Event
        </button>
        <button
          disabled={!!c.edit}
          onClick={() =>
            model.patch({ calendar: { ...c, booking: !c.booking } })
          }
        >
          Find time
        </button>
      </div>
      <p className="calendar-account">{model.account?.email}</p>
      {c.booking ? (
        <BookingPanel model={model} s={s} />
      ) : c.edit ? (
        <EventForm key={c.edit.id} model={model} s={s} />
      ) : null}
      {c.loading ? (
        <p role="status">Loading calendar…</p>
      ) : c.error ? (
        <div className="calendar-message" role="alert">
          <p>{c.error}</p>
          <Button variant="outline" onClick={run(() => model.loadCalendar())}>
            Try again
          </Button>
        </div>
      ) : !c.connected ? (
        <div className="calendar-message">
          <p>Connect your Google Calendar to view and create events.</p>
          <Button
            onClick={() =>
              location.assign(
                `/api/gmail/connect?intent=calendar&account=${encodeURIComponent(model.account!.id)}`,
              )
            }
          >
            Connect Calendar
          </Button>
        </div>
      ) : null}
      {c.connected && !c.booking && (
        <>
          <div
            className="calendar-days"
            style={{
              gridTemplateColumns: `40px repeat(${days.length}, minmax(0,1fr))`,
            }}
          >
            <span />
            {days.map((d) => (
              <div key={dayKey(d)}>
                {d.toLocaleDateString(undefined, {
                  weekday: "short",
                  day: "numeric",
                })}
              </div>
            ))}
          </div>
          {c.events.some((e) => e.start.date) && (
            <div
              className="calendar-all-day-events"
              style={{
                gridTemplateColumns: `40px repeat(${days.length}, minmax(0,1fr))`,
              }}
            >
              <span>All day</span>
              {days.map((d) => (
                <div key={dayKey(d)}>
                  {c.events
                    .filter(
                      (e) =>
                        e.start.date &&
                        e.start.date <= dayKey(d) &&
                        e.end.date! > dayKey(d),
                    )
                    .map((e) => (
                      <button
                        key={e.id}
                        onClick={() =>
                          model.modal({ type: "calendar-detail", value: e })
                        }
                      >
                        {e.summary}
                      </button>
                    ))}
                </div>
              ))}
            </div>
          )}
          <div className="calendar-scroll" ref={pane} tabIndex={-1}>
            <div
              className="calendar-grid"
              style={{
                gridTemplateColumns: `40px repeat(${days.length}, minmax(0,1fr))`,
              }}
            >
              <div className="calendar-hours">
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h}>{String(h).padStart(2, "0")}:00</div>
                ))}
              </div>
              {days.map((d) => {
                const key = dayKey(d);
                return (
                  <div className="calendar-day" key={key} aria-label={key}>
                    {Array.from({ length: 24 }, (_, h) => (
                      <button
                        key={h}
                        className="calendar-slot"
                        aria-label={`Create event ${key} ${String(h).padStart(2, "0")}:00`}
                        style={{ top: h * 52 }}
                        onClick={() =>
                          model.calendarCompose(
                            stamp(
                              new Date(
                                d.getFullYear(),
                                d.getMonth(),
                                d.getDate(),
                                h,
                              ),
                            ),
                          )
                        }
                      />
                    ))}
                    {timedEvents(c.events, d).map(
                      ({ event: e, from, to, column, columns }) => {
                        const a = new Date(e.start.dateTime!);
                        return (
                          <button
                            key={e.id}
                            className="calendar-event"
                            style={{
                              top: (from / 60) * 52,
                              height: Math.max(26, ((to - from) / 60) * 52),
                              left: `calc(${(column / columns) * 100}% + 3px)`,
                              width: `calc(${100 / columns}% - 6px)`,
                              right: "auto",
                            }}
                            onClick={() =>
                              model.modal({ type: "calendar-detail", value: e })
                            }
                          >
                            <strong>{e.summary}</strong>
                            <span>
                              {e.start.date
                                ? "All day"
                                : a.toLocaleTimeString(undefined, {
                                    hour: "2-digit",
                                    minute: "2-digit",
                                  })}
                            </span>
                          </button>
                        );
                      },
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </>
      )}
    </aside>
  );
}
function EventForm({ model, s }: { model: MailController; s: Snapshot }) {
  const edit = s.calendar!.edit!,
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [allDay, setAllDay] = useState(!!edit.event?.start.date),
    [notifyGuests, setNotifyGuests] = useState(false);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const values = Object.fromEntries(new FormData(e.currentTarget));
    setBusy(true);
    setError("");
    try {
      const accountId = model.account?.id;
      await model.call(
        edit.event
          ? "CALENDAR_UPDATE"
          : edit.kind === "booking"
            ? "CALENDAR_BOOK"
            : "CALENDAR_CREATE",
        {
          ...(edit.event ? { etag: edit.event.etag, notifyGuests } : {}),
          ...(edit.kind === "booking"
            ? {
                guests: values.guests,
                sendInvitations: notifyGuests,
                rules: edit.rules,
                date: edit.date,
              }
            : {}),
          event: {
            ...values,
            id: edit.id,
            allDay,
            start: allDay
              ? values.start
              : new Date(String(values.start)).toISOString(),
            end: allDay
              ? values.end
              : new Date(String(values.end)).toISOString(),
          },
        },
      );
      if (model.account?.id !== accountId) return;
      model.patch({
        calendar: { ...model.snapshot.calendar!, edit: undefined },
      });
      await model.loadCalendar();
      model.toast(
        edit.event
          ? "Event updated."
          : edit.kind === "booking"
            ? "Meeting booked."
            : "Event created.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create event.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="calendar-form"
      aria-label={
        edit.event
          ? "Edit event"
          : edit.kind === "booking"
            ? "Book meeting"
            : "Create event"
      }
      onSubmit={submit}
    >
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="event-title">Title</FieldLabel>
          <Input
            id="event-title"
            name="summary"
            autoFocus
            required
            maxLength={500}
            defaultValue={
              edit.event?.summary || model.snapshot.draft?.subject || ""
            }
          />
        </Field>
        <label className="calendar-all-day">
          <input
            type="checkbox"
            disabled={edit.kind === "booking"}
            checked={allDay}
            onChange={(e) => setAllDay(e.target.checked)}
          />
          All day
        </label>
        <Field>
          <FieldLabel htmlFor="event-start">Start</FieldLabel>
          <Input
            key={`start-${allDay}`}
            id="event-start"
            name="start"
            type={allDay ? "date" : "datetime-local"}
            defaultValue={allDay ? edit.start.slice(0, 10) : edit.start}
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="event-end">End</FieldLabel>
          <Input
            key={`end-${allDay}`}
            id="event-end"
            name="end"
            type={allDay ? "date" : "datetime-local"}
            defaultValue={
              allDay
                ? edit.event?.end.date ||
                  dayKey(new Date(Date.parse(edit.end) + 86400000))
                : edit.end
            }
            required
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="event-location">Location</FieldLabel>
          <Input
            id="event-location"
            name="location"
            maxLength={1000}
            defaultValue={edit.event?.location || ""}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="event-description">Description</FieldLabel>
          <textarea
            id="event-description"
            name="description"
            rows={3}
            maxLength={10000}
            defaultValue={edit.event?.description || ""}
          />
        </Field>
        {edit.kind === "booking" && (
          <Field>
            <FieldLabel htmlFor="event-guests">
              Guest email addresses
            </FieldLabel>
            <Input id="event-guests" name="guests" required maxLength={4000} />
          </Field>
        )}
        {edit.kind === "booking" || !!edit.event?.guestCount ? (
          <label className="calendar-all-day">
            <input
              type="checkbox"
              checked={notifyGuests}
              onChange={(e) => setNotifyGuests(e.target.checked)}
              required
            />
            {edit.kind === "booking"
              ? "Send Calendar invitations to these guests."
              : `Notify ${edit.event?.guestCount} guests about this change.`}
          </label>
        ) : (
          <p>Only on your calendar. No guests or invitations.</p>
        )}
        {error && <p role="alert">{error}</p>}
        <div>
          <Button
            type="submit"
            disabled={
              busy ||
              !s.calendar?.connected ||
              ((edit.kind === "booking" || !!edit.event?.guestCount) &&
                !notifyGuests)
            }
          >
            {busy
              ? "Saving…"
              : edit.kind === "booking"
                ? "Confirm booking"
                : "Save event"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={() =>
              model.patch({ calendar: { ...s.calendar!, edit: undefined } })
            }
          >
            Cancel
          </Button>
        </div>
      </FieldGroup>
    </form>
  );
}

export function CalendarDeleteConfirm({
  model,
  event,
}: {
  model: MailController;
  event: CalendarEvent;
}) {
  const [busy, setBusy] = useState(false),
    [notify, setNotify] = useState(false),
    [error, setError] = useState("");
  return (
    <div className="form-stack">
      <p>
        Delete “{event.summary}” from Google Calendar?
        {event.recurringEventId ? " Only this occurrence will be removed." : ""}
      </p>
      {!!event.guestCount && (
        <label className="calendar-all-day">
          <input
            type="checkbox"
            checked={notify}
            onChange={(e) => setNotify(e.target.checked)}
          />{" "}
          Notify {event.guestCount} guests about the cancellation.
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <Button
          variant="ghost"
          disabled={busy}
          onClick={() => model.modal(null)}
        >
          Cancel
        </Button>
        <Button
          disabled={busy || (!!event.guestCount && !notify)}
          onClick={() =>
            void (async () => {
              setBusy(true);
              setError("");
              const accountId = model.account?.id;
              try {
                await model.call("CALENDAR_DELETE", {
                  id: event.id,
                  etag: event.etag,
                  notifyGuests: notify,
                });
                if (model.account?.id !== accountId) return;
                model.modal(null);
                await model.loadCalendar();
                model.toast("Event deleted.");
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            })()
          }
        >
          {busy ? "Deleting…" : "Delete event"}
        </Button>
      </div>
    </div>
  );
}
