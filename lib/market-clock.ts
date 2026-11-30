// The US market's clock, read off New York wall time. Weekends are known;
// holidays are not, and nothing here needs them: on a holiday the "last close" is
// simply a day early, which only makes a reading look fresher than it must be.

/** New York's weekday (1 Mon … 7 Sun) and minutes past midnight. */
export function newYorkClock(now: Date = new Date()): { day: number; mins: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(get("weekday")) + 1;
  return { day, mins: (Number(get("hour")) % 24) * 60 + Number(get("minute")) };
}

/** The regular session: 9:30 am to 4:00 pm New York, Monday to Friday. */
export function marketOpen(now: Date = new Date()): boolean {
  const { day, mins } = newYorkClock(now);
  return day >= 1 && day <= 5 && mins >= 570 && mins < 960;
}

/** When the last regular session ended (the latest weekday 4:00 pm New York at or
 *  before now), in epoch milliseconds. */
export function lastCloseMs(now: Date = new Date()): number {
  const { day, mins } = newYorkClock(now);
  const weekday = day >= 1 && day <= 5;
  let back: number; // minutes since that close
  if (weekday && mins >= 960) back = mins - 960;
  else {
    let d = 1;
    while ((((day - d - 1) % 7) + 7) % 7 >= 5) d++; // step back over Saturday and Sunday
    back = mins + (d - 1) * 1440 + 480;
  }
  return now.getTime() - back * 60_000;
}
