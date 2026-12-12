/**
 * Deterministic date handling. Relative dates are always calculated in code
 * from the server's India Standard Time date, never by the language model, so
 * the same utterance always produces the same date (FR-05).
 */

const IST = 'Asia/Kolkata';
export const BOOKING_WINDOW_DAYS = 7;

const MONTHS = [
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
];

const MONTH_SHORT = MONTHS.map((m) => m.slice(0, 3));

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

export type DateParseResult =
  | { ok: true; date: string }
  | { ok: false; code: 'UNPARSED' | 'DATE_OUT_OF_RANGE' };

/** Today's date in India Standard Time as YYYY-MM-DD. */
export function istToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function toUtc(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

export function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function addDays(dateStr: string, days: number): string {
  return fromUtc(toUtc(dateStr) + days * 86400000);
}

/** Whole days from a to b (b - a). */
export function diffDays(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / 86400000);
}

export function weekdayIndex(dateStr: string): number {
  return new Date(toUtc(dateStr)).getUTCDay();
}

function isoIfValid(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const ms = Date.UTC(year, month - 1, day);
  const d = new Date(ms);
  if (d.getUTCFullYear() !== year || d.getUTCMonth() !== month - 1 || d.getUTCDate() !== day) {
    return null;
  }
  return fromUtc(ms);
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/(\d+)(st|nd|rd|th)\b/g, '$1')
    .replace(/[,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inWindow(date: string, today: string): boolean {
  const delta = diffDays(today, date);
  return delta >= 0 && delta <= BOOKING_WINDOW_DAYS;
}

/** Parse a spoken or typed date into YYYY-MM-DD, then apply the 7 day window. */
export function parseDateQuery(input: string, today = istToday()): DateParseResult {
  const text = normalize(input);
  if (!text) return { ok: false, code: 'UNPARSED' };

  const parsed = parseAnyDate(text, today);
  if (!parsed) return { ok: false, code: 'UNPARSED' };
  if (!inWindow(parsed, today)) return { ok: false, code: 'DATE_OUT_OF_RANGE' };
  return { ok: true, date: parsed };
}

function parseAnyDate(text: string, today: string): string | null {
  // ISO date, e.g. from a date picker.
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return isoIfValid(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  // DD/MM/YYYY, DD-MM or DD.MM (India order). A 4 digit year wins; otherwise
  // the current IST year is used.
  const numeric = text.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?$/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    let year = numeric[3] ? Number(numeric[3]) : Number(today.slice(0, 4));
    if (year < 100) year += 2000;
    const date = isoIfValid(year, month, day);
    if (date) return date;
  }

  const [yearOfToday, monthOfToday, dayOfToday] = today.split('-').map(Number);

  if (/\byesterday\b/.test(text)) return addDays(today, -1);
  if (/\bday after tomorrow\b|\bovermorrow\b/.test(text)) return addDays(today, 2);
  if (/\btomorrow\b|\btmrw\b|\btom\b/.test(text)) return addDays(today, 1);
  if (/\btoday\b|\btonight\b/.test(text)) return today;
  if (/\bnext week\b/.test(text)) return addDays(today, 7);

  // "in 3 days", "after 2 days", "3 days from now"
  const inDays = text.match(/(?:in|after)\s+(\d{1,2})\s+days?|(\d{1,2})\s+days?\s+from\s+now/);
  if (inDays) {
    const n = Number(inDays[1] ?? inDays[2]);
    return addDays(today, n);
  }

  // "10 december", "10th of december 2026", "december 10"
  const monthPattern = MONTHS.join('|');
  const monthShortPattern = MONTH_SHORT.join('|');
  let match = text.match(
    new RegExp(`\\b(\\d{1,2})\\s+(?:of\\s+)?(${monthPattern}|${monthShortPattern})\\b(?:\\s+(\\d{4}))?`)
  );
  if (match) {
    const day = Number(match[1]);
    const month = monthIndex(match[2]);
    const year = match[3] ? Number(match[3]) : yearOfToday;
    const date = isoIfValid(year, month, day);
    if (date) return date;
  }

  match = text.match(
    new RegExp(`\\b(${monthPattern}|${monthShortPattern})\\s+(\\d{1,2})\\b(?:\\s*,?\\s*(\\d{4}))?`)
  );
  if (match) {
    const month = monthIndex(match[1]);
    const day = Number(match[2]);
    const year = match[3] ? Number(match[3]) : yearOfToday;
    const date = isoIfValid(year, month, day);
    if (date) return date;
  }

  // Weekday names. "next friday" and plain "friday" both mean the upcoming
  // occurrence after today; if today is that weekday it means one week later.
  const weekdayMatch = text.match(new RegExp(`\\b(${WEEKDAYS.join('|')})\\b`));
  if (weekdayMatch) {
    const target = WEEKDAYS.indexOf(weekdayMatch[1]);
    const todayIndex = weekdayIndex(today);
    let delta = (target - todayIndex + 7) % 7;
    if (delta === 0) delta = 7;
    return addDays(today, delta);
  }

  // A bare day number means that day this month, or next month if it has passed.
  const bareDay = text.match(/^(\d{1,2})$/);
  if (bareDay) {
    const day = Number(bareDay[1]);
    const thisMonth = isoIfValid(yearOfToday, monthOfToday, day);
    if (thisMonth && day >= dayOfToday) return thisMonth;
    const nextMonth = monthOfToday === 12 ? 1 : monthOfToday + 1;
    const nextYear = monthOfToday === 12 ? yearOfToday + 1 : yearOfToday;
    return isoIfValid(nextYear, nextMonth, day);
  }

  return null;
}

function monthIndex(name: string): number {
  const short = MONTH_SHORT.indexOf(name);
  if (short >= 0) return short + 1;
  return MONTHS.indexOf(name) + 1;
}

export function formatLong(dateStr: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(`${dateStr}T00:00:00Z`));
}

export function formatShort(dateStr: string): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'UTC',
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  }).format(new Date(`${dateStr}T00:00:00Z`));
}

/** Accepts "06:10:00" or "06:10" and returns HH:MM. */
export function hhmm(time: string): string {
  return time.slice(0, 5);
}

export function durationMinutes(departure: string, arrival: string, arrivesNextDay: boolean): number {
  const [dh, dm] = hhmm(departure).split(':').map(Number);
  const [ah, am] = hhmm(arrival).split(':').map(Number);
  let minutes = ah * 60 + am - (dh * 60 + dm);
  if (arrivesNextDay) minutes += 1440;
  if (minutes < 0) minutes += 1440;
  return minutes;
}

export function formatDuration(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}
