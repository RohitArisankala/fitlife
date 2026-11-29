/** Calendar-day helpers. Days are YYYY-MM-DD strings in the member's own timezone. */

export const dayRe = /^\d{4}-\d{2}-\d{2}$/;

export const isoDay = (d: Date) => d.toISOString().slice(0, 10);

export function shiftDay(day: string, n: number) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDay(d);
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** The member's local calendar day for a timestamp (falls back to India time for unknown zones). */
export function localDay(at: Date, timeZone: string) {
  let f = formatters.get(timeZone);
  if (!f) {
    try {
      f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
    } catch {
      f = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' });
    }
    formatters.set(timeZone, f);
  }
  return f.format(at);
}

/** Minutes east of UTC that `timeZone` is at instant `at` (e.g. +330 for India). */
export function tzOffsetMinutes(at: Date, timeZone: string) {
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
        .formatToParts(at)
        .map((p) => [p.type, p.value]),
    );
    const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute);
    return Math.round((asUtc - Math.floor(at.getTime() / 60000) * 60000) / 60000);
  } catch {
    return 330;
  }
}

/** The UTC instant of a wall-clock time (`minutes` after local midnight on `day`) in `timeZone`. */
export function zonedTime(day: string, minutes: number, timeZone: string) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = Date.UTC(y, m - 1, d, 0, minutes);
  const offset = tzOffsetMinutes(new Date(guess), timeZone);
  const first = guess - offset * 60000;
  // Re-check once in case the guess crossed a DST change.
  const offset2 = tzOffsetMinutes(new Date(first), timeZone);
  return new Date(guess - offset2 * 60000);
}

/** Monday (YYYY-MM-DD) of the week containing `day`. */
export function mondayOf(day: string) {
  const dow = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return shiftDay(day, -dow);
}

/** Days between two YYYY-MM-DD strings (b − a). */
export const dayDiff = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
