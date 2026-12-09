/**
 * When each kind of market's price feed pauses, shared by the app and the operator (no imports).
 * Times are US Eastern. Phoenix's equity prices include overnight sessions, so US stocks and ETFs trade from
 * Sunday 8 PM to Friday 8 PM ET, except NYSE full-day holidays (closed from 8 PM ET the evening before until 8 PM
 * ET on the holiday). Gold and FX close from Friday 5 PM to Sunday 6 PM ET; gold also pauses 5–6 PM ET Monday to
 * Thursday. Crypto never closes.
 */

/** NYSE full-day holidays (observed dates), 2026 and 2027. Update yearly. */
const NYSE_HOLIDAYS = new Set([
  '2026-01-01', '2026-01-19', '2026-02-16', '2026-04-03', '2026-05-25', '2026-06-19', '2026-07-03', '2026-09-07',
  '2026-11-26', '2026-12-25',
  '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06',
  '2027-11-25', '2027-12-24',
])

const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
})

function easternParts(time: number) {
  const parts = Object.fromEntries(eastern.formatToParts(time).map(({ type, value }) => [type, value]))
  return { date: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) }
}

const HOUR = 60
const isClosed = (kind: string, time: number) => {
  const { date, weekday, minutes } = easternParts(time)
  if (kind === 'stock' || kind === 'etf') {
    if (weekday === 'Sat' || (weekday === 'Fri' && minutes >= 20 * HOUR) || (weekday === 'Sun' && minutes < 20 * HOUR)) return true
    if (NYSE_HOLIDAYS.has(date) && minutes < 20 * HOUR) return true
    const tomorrow = easternParts(time + 24 * 3_600_000).date
    return NYSE_HOLIDAYS.has(tomorrow) && minutes >= 20 * HOUR
  }
  if (kind === 'commodity' || kind === 'fx') {
    if (weekday === 'Sat' || (weekday === 'Fri' && minutes >= 17 * HOUR) || (weekday === 'Sun' && minutes < 18 * HOUR)) return true
    return kind === 'commodity' && minutes >= 17 * HOUR && minutes < 18 * HOUR
  }
  return false
}

const STEP_MS = 15 * 60_000
const MAX_LOOKAHEAD_MS = 5 * 24 * 3_600_000

/** Whether the market's feed is paused by its trading hours, and when it reopens (to the next quarter hour). */
export function marketSession(kind: string, now: number): { closed: boolean; reopensAt: number | null } {
  if (!isClosed(kind, now)) return { closed: false, reopensAt: null }
  // Session boundaries fall on quarter hours in Eastern time.
  let time = Math.ceil(now / STEP_MS) * STEP_MS
  for (const end = now + MAX_LOOKAHEAD_MS; time <= end; time += STEP_MS) if (!isClosed(kind, time)) return { closed: true, reopensAt: time }
  return { closed: true, reopensAt: null }
}
