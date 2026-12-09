// Which services run on a given date, from calendar.txt (weekly patterns over a date range) and
// calendar_dates.txt (added or removed single dates).

import type { GtfsFeed } from "./feed.ts";

const WEEKDAY_COLUMNS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
const SERVICE_ADDED = "1";

/** Service ids active on `date` (YYYYMMDD). */
export function activeServiceIds(feed: GtfsFeed, date: string): Set<string> {
  const weekday = WEEKDAY_COLUMNS[parseDate(date).getDay()];
  const active = new Set(
    feed.calendar
      .filter(
        (service) =>
          service.start_date <= date && service.end_date >= date && service[weekday] === "1",
      )
      .map((service) => service.service_id),
  );
  for (const exception of feed.calendarDates) {
    if (exception.date !== date) continue;
    if (exception.exception_type === SERVICE_ADDED) active.add(exception.service_id);
    else active.delete(exception.service_id);
  }
  return active;
}

/** First and last service dates covered by the feed's calendar, YYYYMMDD. */
export function servicePeriod(feed: GtfsFeed): { start: string; end: string } {
  const starts = feed.calendar.map((service) => service.start_date);
  const ends = feed.calendar.map((service) => service.end_date);
  const exceptionDates = feed.calendarDates.map((exception) => exception.date);
  const allStarts = (starts.length > 0 ? starts : exceptionDates).sort();
  const allEnds = (ends.length > 0 ? ends : exceptionDates).sort();
  return { start: allStarts[0], end: allEnds.at(-1)! };
}

function parseDate(date: string): Date {
  return new Date(Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)));
}

/**
 * A typical service date for the given days of the week (0 = Sunday … 6 = Saturday), on or after
 * `from` (YYYYMMDD) where the feed allows it.
 *
 * Feeds often open with a short temporary schedule (a detour, a holiday week) before the regular
 * one. So this looks at every matching date in the service period, skips dates that
 * calendar_dates.txt changes (holidays), finds the set of services that runs on most of them, and
 * returns the earliest date on or after `from` with exactly that set. If the feed ends before
 * `from`, the whole period is used. Returns undefined when no date matches.
 */
export function typicalServiceDate(
  feed: GtfsFeed,
  daysOfWeek: number[],
  from: string,
): string | undefined {
  const { start, end } = servicePeriod(feed);
  const exceptionDates = new Set(feed.calendarDates.map((exception) => exception.date));
  const candidates: { date: string; services: string }[] = [];
  for (let day = parseDate(start); formatDate(day) <= end; day.setDate(day.getDate() + 1)) {
    const date = formatDate(day);
    if (!daysOfWeek.includes(day.getDay()) || exceptionDates.has(date)) continue;
    const services = [...activeServiceIds(feed, date)].sort().join(",");
    if (services) candidates.push({ date, services });
  }
  const counts = new Map<string, number>();
  for (const candidate of candidates) {
    counts.set(candidate.services, (counts.get(candidate.services) ?? 0) + 1);
  }
  const upcoming = candidates.filter((candidate) => candidate.date >= from);
  const pool = upcoming.length > 0 ? upcoming : candidates;
  let best: { date: string; services: string } | undefined;
  for (const candidate of pool) {
    const count = counts.get(candidate.services) ?? 0;
    if (!best || count > (counts.get(best.services) ?? 0)) best = candidate;
  }
  return best?.date;
}

function formatDate(day: Date): string {
  const month = String(day.getMonth() + 1).padStart(2, "0");
  return `${day.getFullYear()}${month}${String(day.getDate()).padStart(2, "0")}`;
}
