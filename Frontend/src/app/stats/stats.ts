export interface Count { name: string; count: number; }
export interface DayCount { day: string; count: number; }
export interface Bar { from: string; to: string; count: number; }

/** One bar per day; per week if that would be too many. The last week ends today. */
export function bars(days: DayCount[]): Bar[] {
  if (days.length <= 90) return days.map(d => ({ from: d.day, to: d.day, count: d.count }));
  const result: Bar[] = [];
  for (let end = days.length; end > 0; end -= 7) {
    const week = days.slice(Math.max(0, end - 7), end);
    // An incomplete first week would look like a slump
    if (week.length === 7) result.unshift({ from: week[0].day, to: week[6].day, count: week.reduce((n, d) => n + d.count, 0) });
  }
  return result;
}

/** A round, even number at or above the highest value. */
export function niceMax(max: number): number {
  if (max <= 2) return 2;
  const power = 10 ** Math.floor(Math.log10(max));
  const step = [1, 2, 3, 4, 5, 6, 8, 10].find(s => s * power >= max)! * power;
  return step % 2 ? step + 1 : step;
}

/** The first ones, the rest together. */
export function top(counts: Count[], unnamed: string, limit = 8): Count[] {
  const named = counts.map(c => ({ ...c, name: c.name || unnamed }));
  if (named.length <= limit) return named;
  const rest = named.slice(limit - 1);
  return [...named.slice(0, limit - 1), { name: `${rest.length} others`, count: rest.reduce((n, c) => n + c.count, 0) }];
}

/** Compared with the same time before. */
export function change(now: number, before: number): string {
  if (!before) return now ? 'none in the period before' : '';
  const percent = Math.round((now / before - 1) * 100);
  return `${percent > 0 ? '+' : percent < 0 ? '−' : '±'}${Math.abs(percent)} % vs. the period before`;
}
