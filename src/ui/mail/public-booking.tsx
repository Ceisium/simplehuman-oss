"use client";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { zonedDay, type TimeSlot } from "../../core/availability";
import "./booking.css";
export function PublicBooking({ code }: { code: string }) {
  const [info, setInfo] = useState<any>(null),
    [date, setDate] = useState(""),
    [slots, setSlots] = useState<TimeSlot[]>([]),
    [slot, setSlot] = useState<TimeSlot | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [confirmed, setConfirmed] = useState<any>(null),
    [requestId, setRequestId] = useState(() =>
      crypto.randomUUID().replaceAll("-", ""),
    );
  useEffect(() => {
    let live = true;
    fetch(`/api/booking/${code}`, {
      cache: "no-store",
      referrerPolicy: "no-referrer",
    })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw Error(data.error);
        if (live) {
          setInfo(data);
          setDate(
            zonedDay(
              Date.now() + data.rules.notice * 60000,
              data.rules.timeZone,
            ),
          );
        }
      })
      .catch((e) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [code]);
  useEffect(() => {
    if (!date) return;
    let live = true;
    setBusy(true);
    setSlot(null);
    setSlots([]);
    setError("");
    fetch(`/api/booking/${code}?date=${encodeURIComponent(date)}`, {
      cache: "no-store",
      referrerPolicy: "no-referrer",
    })
      .then(async (r) => {
        const data = await r.json();
        if (!r.ok) throw Error(data.error);
        if (live) setSlots(data.slots);
      })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
  }, [code, date]);
  const time = (stamp: string) =>
    new Date(stamp).toLocaleTimeString(undefined, {
      timeZone: info.rules.timeZone,
      hour: "2-digit",
      minute: "2-digit",
    });
  async function book(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !slot) return;
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(event.currentTarget));
    try {
      const response = await fetch(`/api/booking/${code}`, {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: {
          "Content-Type": "application/json",
          "X-Simplehuman-Booking": "1",
        },
        body: JSON.stringify({
          ...data,
          ...slot,
          requestId,
          consent: data.consent === "on",
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error);
      setConfirmed(result);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="public-booking">
      <div className="booking-brand">
        Simplehuman <span>by Ceisium</span>
      </div>
      <section className="booking-card">
        {confirmed ? (
          <>
            <h1>Meeting booked.</h1>
            <p>{confirmed.title}</p>
            <p>
              {new Date(confirmed.start).toLocaleString(undefined, {
                timeZone: confirmed.timeZone,
              })}{" "}
              – {time(confirmed.end)}
            </p>
            <p>{confirmed.timeZone}</p>
            {confirmed.location && <p>{confirmed.location}</p>}
            <p>The Calendar invitation is on its way to your email.</p>
          </>
        ) : (
          <>
            <h1>{info?.title || "Book a meeting"}</h1>
            {info && (
              <>
                <p>
                  {info.host} · {info.rules.duration} minutes
                </p>
                <p className="booking-zone">
                  Times shown in {info.rules.timeZone}
                </p>
                <Field>
                  <FieldLabel htmlFor="booking-date">Date</FieldLabel>
                  <Input
                    id="booking-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    min={zonedDay(Date.now(), info.rules.timeZone)}
                    max={zonedDay(
                      Date.now() + info.rules.daysAhead * 86400000,
                      info.rules.timeZone,
                    )}
                  />
                </Field>
                {busy && !slot ? (
                  <p role="status">Checking available times…</p>
                ) : (
                  <div className="booking-slots">
                    {slots.map((s) => (
                      <Button
                        key={s.start}
                        variant={
                          slot?.start === s.start ? "default" : "outline"
                        }
                        onClick={() => {
                          if (slot?.start !== s.start)
                            setRequestId(
                              crypto.randomUUID().replaceAll("-", ""),
                            );
                          setSlot(s);
                        }}
                      >
                        {time(s.start)}
                      </Button>
                    ))}
                    {!slots.length && (
                      <p>No free times on this date. Choose another date.</p>
                    )}
                  </div>
                )}
                {slot && (
                  <form onSubmit={book}>
                    <FieldGroup>
                      <p>
                        {time(slot.start)} – {time(slot.end)}
                      </p>
                      <Field>
                        <FieldLabel htmlFor="guest-name">Your name</FieldLabel>
                        <Input
                          id="guest-name"
                          name="name"
                          onChange={() =>
                            setRequestId(
                              crypto.randomUUID().replaceAll("-", ""),
                            )
                          }
                          required
                          maxLength={100}
                        />
                      </Field>
                      <Field>
                        <FieldLabel htmlFor="guest-email">
                          Your email
                        </FieldLabel>
                        <Input
                          id="guest-email"
                          name="email"
                          type="email"
                          onChange={() =>
                            setRequestId(
                              crypto.randomUUID().replaceAll("-", ""),
                            )
                          }
                          required
                          maxLength={254}
                        />
                      </Field>
                      <label className="booking-consent">
                        <input type="checkbox" name="consent" required /> Share
                        my name and email with {info.host} and Google Calendar
                        to book this time and receive an invitation.
                      </label>
                      <Button type="submit" disabled={busy}>
                        {busy ? "Booking…" : "Confirm booking"}
                      </Button>
                    </FieldGroup>
                  </form>
                )}
              </>
            )}
            {!info && !error && <p role="status">Opening booking page…</p>}
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </section>
    </main>
  );
}
