/** Formatting helpers shared by the tools. */

/** "25 años y 3 meses", "8 meses", "1 año". */
export function formatMonths(total: number): string {
  const months = Math.max(0, Math.round(total));
  const y = Math.floor(months / 12);
  const m = months % 12;
  const years = y ? `${y} ${y === 1 ? 'año' : 'años'}` : '';
  const rest = m ? `${m} ${m === 1 ? 'mes' : 'meses'}` : '';
  if (years && rest) return `${years} y ${rest}`;
  return years || rest || '0 meses';
}

/** Round axis ticks (1/2/5 × 10^n) that include 0 and cover [min, max]. */
export function niceTicks(min: number, max: number, target = 4): number[] {
  if (min === max) {
    max = min + 1;
  }
  const raw = (max - min) / target;
  const pow = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 5, 10].map(f => f * pow).find(s => s >= raw) ?? 10 * pow;
  const start = Math.floor(min / step) * step;
  const end = Math.ceil(max / step) * step;
  const ticks: number[] = [];
  for (let v = start; v <= end + step / 2; v += step) {
    ticks.push(Math.abs(v) < step / 1e6 ? 0 : v);
  }
  return ticks;
}

/** Number of payments as time: 18 monthly payments → "1 año y 6 meses"; 6 quarterly → "1 año y 6 meses". */
export function formatPeriods(periods: number, periodsPerYear: number): string {
  return formatMonths(periods * 12 / (periodsPerYear || 12));
}
