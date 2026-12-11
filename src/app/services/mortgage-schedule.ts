import { FormMortgage, RateType } from '../models/form-mortgage/form-mortgage.module';

/**
 * Amortization engine shared by the table, the form preview and the simulators.
 *
 * French amortization (constant payment) with rate changes: whenever the rate changes
 * (end of the fixed period of a variable or mixed mortgage) the bank recalculates the
 * payment so that the outstanding capital is repaid in the remaining term at the new rate.
 * The variable rate is Euribor + spread with a constant Euribor assumption, floored at 0 %
 * (Spanish law does not allow negative mortgage interest).
 */

export interface ScheduleRow {
  period: number;
  /** Annual rate (TIN, %) applied in this period. */
  rate: number;
  /** Payment of the period (interest + capital). */
  monthlyFee: number;
  /** Interest of the period. */
  fees: number;
  /** Capital repaid in the period. */
  capital: number;
  /** Capital repaid so far. */
  amortization: number;
  remainingCapital: number;
}

export interface RateStep {
  /** First period in which `rate` applies. */
  fromPeriod: number;
  rate: number;
}

export interface RunResult {
  /** Periods until the debt is repaid (the last, partial payment counts as a fraction). */
  periods: number;
  interest: number;
  /** Base payment of the first simulated period (without extra payments). */
  firstPayment: number;
  rows: ScheduleRow[];
}

const EPS = 0.005;

export function rateTypeOf(m: Partial<FormMortgage> | null | undefined): RateType {
  return m?.rateType === 'variable' || m?.rateType === 'mixed' ? m.rateType : 'fixed';
}

export function isVariableRate(m: Partial<FormMortgage> | null | undefined): boolean {
  return rateTypeOf(m) !== 'fixed';
}

export function totalPeriods(m: FormMortgage): number {
  return Math.round(m.years * (m.periodsPerYear || 12));
}

/** Number of periods at the initial rate (the whole term for fixed mortgages). */
export function fixedPeriods(m: FormMortgage): number {
  const n = totalPeriods(m);
  if (!isVariableRate(m)) return n;
  return Math.min(n, Math.max(0, Math.round((m.fixedYears ?? 0) * (m.periodsPerYear || 12))));
}

/** Euribor + spread, floored at 0 %. */
export function variableRate(m: FormMortgage): number {
  return Math.max(0, round4((m.euribor ?? 0) + (m.spread ?? 0)));
}

/** Annual rate (%) of a period (1-based). */
export function rateForPeriod(m: FormMortgage, period: number): number {
  return period <= fixedPeriods(m) ? m.interestRate : variableRate(m);
}

/** Rate steps over the term: one for fixed mortgages, two when the rate changes. */
export function rateSteps(m: FormMortgage): RateStep[] {
  const fixed = fixedPeriods(m);
  const steps: RateStep[] = [];
  if (fixed > 0) steps.push({ fromPeriod: 1, rate: m.interestRate });
  if (fixed < totalPeriods(m) && (fixed === 0 || variableRate(m) !== m.interestRate)) {
    steps.push({ fromPeriod: fixed + 1, rate: variableRate(m) });
  }
  return steps;
}

/** Payment that repays `principal` in `n` periods at `annualRatePct`. */
export function annuity(principal: number, annualRatePct: number, periodsPerYear: number, n: number): number {
  if (principal <= 0 || n <= 0) return 0;
  const r = annualRatePct / 100 / periodsPerYear;
  if (r === 0) return principal / n;
  return (principal * r) / (1 - Math.pow(1 + r, -n));
}

/** Whole periods needed to repay `capital` with `payment` at `annualRatePct` (Infinity if it never ends). */
export function periodsToRepay(capital: number, payment: number, annualRatePct: number, periodsPerYear: number): number {
  const r = annualRatePct / 100 / periodsPerYear;
  const n = r === 0 ? capital / payment : -Math.log(1 - (r * capital) / payment) / Math.log(1 + r);
  if (!isFinite(n) || isNaN(n)) return Infinity;
  // Floating point noise: 299.9999999 → 300, but 299.4 → 300 (one last partial payment)
  return Math.abs(n - Math.round(n)) < 1e-6 ? Math.round(n) : Math.ceil(n);
}

/**
 * Simulates the loan from `startPeriod` (payments already made) with `capital` outstanding,
 * paying `basePayment` (+ `extraPerPeriod`, which goes entirely to capital) every period.
 *
 * At each rate change the base payment is recalculated keeping the current remaining term,
 * i.e. the number of payments the loan would still need at the old rate. With no extra
 * payments this is the contractual term; after a prepayment that reduced the term it is the
 * shortened term, which is how Spanish banks recalculate at each review.
 */
export function runFrom(
  m: FormMortgage,
  startPeriod: number,
  capital: number,
  basePayment: number,
  extraPerPeriod = 0,
  collectRows = false,
): RunResult {
  const ppy = m.periodsPerYear || 12;
  const maxPeriod = startPeriod + totalPeriods(m) + 1200; // guard against payments that never repay the loan
  const rows: ScheduleRow[] = [];
  let remaining = capital;
  let payment = basePayment;
  let periods = 0;
  let interestTotal = 0;
  let amortized = 0;

  for (let p = startPeriod + 1; remaining > EPS && p <= maxPeriod; p++) {
    const rate = rateForPeriod(m, p);
    if (p > startPeriod + 1) {
      const prevRate = rateForPeriod(m, p - 1);
      if (prevRate !== rate) {
        const n = periodsToRepay(remaining, payment, prevRate, ppy);
        if (isFinite(n)) payment = annuity(remaining, rate, ppy, n);
      }
    }

    const interest = remaining * rate / 100 / ppy;
    const due = payment + extraPerPeriod;
    if (due <= interest) { periods = Infinity; break; }
    const principal = Math.min(due - interest, remaining);
    const paid = principal + interest;
    remaining -= principal;
    if (remaining < EPS) remaining = 0;
    interestTotal += interest;
    amortized += principal;
    periods += paid >= due - 1e-9 ? 1 : paid / due;

    if (collectRows) {
      rows.push({
        period: p, rate, monthlyFee: paid, fees: interest, capital: principal,
        amortization: amortized, remainingCapital: remaining,
      });
    }
  }

  return { periods, interest: interestTotal, firstPayment: basePayment, rows };
}

/** Full amortization schedule from the first payment. */
export function buildSchedule(m: FormMortgage): ScheduleRow[] {
  if (!m?.amount || !m.years) return [];
  const n = totalPeriods(m);
  const payment = annuity(m.amount, rateForPeriod(m, 1), m.periodsPerYear || 12, n);
  return runFrom(m, 0, m.amount, payment, 0, true).rows;
}

/**
 * Where the loan stands with `capital` outstanding: number of payments already made
 * and the base payment due next. Used when the user types the outstanding capital by hand.
 */
export function positionForCapital(schedule: ScheduleRow[], capital: number): { startPeriod: number; payment: number } {
  if (!schedule.length) return { startPeriod: 0, payment: 0 };
  // Payments made = rows that still leave at least `capital` outstanding
  const idx = schedule.findIndex(r => r.remainingCapital < capital - EPS);
  const startPeriod = idx === -1 ? schedule.length : idx;
  return { startPeriod, payment: paymentAfter(schedule, startPeriod) };
}

/** Base payment due after `startPeriod` payments, according to the original schedule. */
export function paymentAfter(schedule: ScheduleRow[], startPeriod: number): number {
  return schedule[Math.min(Math.max(startPeriod, 0), schedule.length - 1)]?.monthlyFee ?? 0;
}

/** Short label of the rate: "2,5 %" or "2 % → 3,25 %". */
export function rateSummary(m: FormMortgage): string {
  const steps = rateSteps(m);
  return steps.map(s => formatPct(s.rate)).join(' → ');
}

export const RATE_TYPE_LABELS: Record<RateType, string> = {
  fixed: 'Fija',
  variable: 'Variable',
  mixed: 'Mixta',
};

/** "Euríbor + 0,75 %" */
export function variableFormula(m: FormMortgage): string {
  return `Euríbor + ${formatPct(m.spread ?? 0)}`;
}

export function formatPct(value: number): string {
  return `${value.toLocaleString('es-ES', { maximumFractionDigits: 3 })} %`;
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}
