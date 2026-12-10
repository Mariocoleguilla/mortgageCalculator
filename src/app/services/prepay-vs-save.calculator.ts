/**
 * "Should I prepay my mortgage or keep the money in a savings account?"
 *
 * Both options are simulated month by month until the end of the current mortgage
 * term, and compared by net worth (savings balance − outstanding debt). To keep the
 * comparison fair the borrower pays the same amount every month in both scenarios:
 *
 *  - Prepay + reduce term: once the loan is paid off early, the payment that is no
 *    longer due goes into the savings account until the original end date.
 *  - Prepay + reduce payment: the difference between the old and the new payment
 *    goes into the savings account every month.
 *  - Save: the lump sum stays in the account; the mortgage runs as scheduled.
 *
 * Variable/mixed mortgages: the mortgage rate can change once (`rateChangeMonth`), and
 * the bank then recalculates the payment of each scenario keeping its remaining term.
 *
 * Savings interest is taxed (Spanish "rendimientos del capital mobiliario" are
 * withheld on every payout), so it compounds monthly at the net rate.
 * All amounts are in the same currency (the app uses EUR as base).
 */

import { annuity, periodsToRepay } from './mortgage-schedule';

export type PrepayStrategy = 'term' | 'payment';

export interface PrepayVsSaveInput {
  /** Outstanding principal today. */
  remainingCapital: number;
  /** Remaining monthly payments. */
  remainingMonths: number;
  /** Mortgage nominal annual rate (TIN), in %. */
  mortgageRate: number;
  /** Variable/mixed mortgages: after `rateChangeMonth` months the mortgage rate becomes `mortgageRateAfter`. */
  mortgageRateAfter?: number | null;
  rateChangeMonth?: number | null;
  /** Lump sum available. */
  amount: number;
  /** Savings account nominal annual rate (TIN), in %. */
  savingsRate: number;
  /** Tax withheld on savings interest, in %. */
  taxRate: number;
  /** Early repayment fee charged by the bank, in % of the amount prepaid. */
  prepaymentFee: number;
  strategy: PrepayStrategy;
  /** Optional promotional period: after `promoMonths`, the account pays `rateAfterPromo`. */
  promoMonths?: number | null;
  rateAfterPromo?: number | null;
}

export interface YearPoint {
  year: number;
  /** Net worth advantage of prepaying over saving at the end of that year (negative → saving wins). */
  advantage: number;
}

export interface PrepayVsSaveResult {
  /** Monthly payment before prepaying (at today's rate). */
  currentPayment: number;
  /** Principal actually repaid (after the fee and capped at the outstanding debt). */
  principalPrepaid: number;
  feePaid: number;
  /** Part of the lump sum not needed to cancel the loan (goes to savings in the prepay scenario). */
  leftoverAfterPayoff: number;

  /** New monthly payment (reduce-payment strategy). */
  newPayment: number;
  /** Months until the loan is repaid after prepaying (reduce-term strategy). */
  monthsAfterPrepay: number;
  monthsSaved: number;

  /** Mortgage interest avoided by prepaying. */
  mortgageInterestSaved: number;
  /** Net interest earned in the prepay scenario by investing freed-up payments. */
  prepaySavingsInterest: number;

  /** Save scenario: gross/net interest of the lump sum and tax paid. */
  savingsGrossInterest: number;
  savingsTax: number;
  savingsNetInterest: number;

  /** Net worth at the original end date in each scenario. */
  prepayFinalWorth: number;
  saveFinalWorth: number;
  /** prepayFinalWorth − saveFinalWorth. Positive → prepaying pays off. */
  advantage: number;
  winner: 'prepay' | 'save' | 'tie';

  /** Constant savings TIN (%) at which both options end equal (no promo), or null if out of range. */
  breakEvenSavingsRate: number | null;
  yearly: YearPoint[];
}

/** Amounts below this are treated as a draw (rounding noise). */
const TIE_THRESHOLD = 1;

/** Standard annuity payment. */
export function annuityPayment(principal: number, annualRatePct: number, months: number): number {
  if (principal <= 0 || months <= 0) return 0;
  const i = annualRatePct / 100 / 12;
  if (i === 0) return principal / months;
  return (principal * i) / (1 - Math.pow(1 + i, -months));
}

interface Scenario {
  debt: number;
  savings: number;
  interestPaid: number;
  /** Net interest earned and tax withheld on the savings balance. */
  netInterest: number;
  tax: number;
  payment: number;
  /** Month in which the debt reached 0 (0 if not yet). */
  paidOffAt: number;
}

export function simulatePrepayVsSave(input: PrepayVsSaveInput): PrepayVsSaveResult {
  return { ...runScenarios(input), breakEvenSavingsRate: findBreakEvenRate(input) };
}

function runScenarios(input: PrepayVsSaveInput): Omit<PrepayVsSaveResult, 'breakEvenSavingsRate'> {
  const n = Math.max(0, Math.round(input.remainingMonths));
  const capital = Math.max(0, input.remainingCapital);
  const amount = Math.max(0, input.amount);
  const changeMonth = input.mortgageRateAfter !== null && input.mortgageRateAfter !== undefined
    && input.rateChangeMonth !== null && input.rateChangeMonth !== undefined
    && input.rateChangeMonth >= 0 && input.rateChangeMonth < n
    ? Math.round(input.rateChangeMonth) : null;
  /** Mortgage annual rate (%) in month k (1-based). */
  const mortgageRateAt = (k: number) =>
    changeMonth !== null && k > changeMonth ? input.mortgageRateAfter! : input.mortgageRate;
  const tax = Math.min(Math.max(input.taxRate, 0), 100) / 100;
  const fee = Math.max(input.prepaymentFee, 0) / 100;
  const promoMonths = input.promoMonths && input.promoMonths > 0 ? input.promoMonths : 0;
  const rateAfterPromo = input.rateAfterPromo ?? input.savingsRate;

  /** Gross monthly savings rate for month k (1-based). */
  const grossMonthlyRate = (k: number) =>
    (promoMonths && k > promoMonths ? rateAfterPromo : input.savingsRate) / 100 / 12;

  const currentPayment = annuityPayment(capital, mortgageRateAt(1), n);

  // Split the lump sum: principal + fee (fee is charged on the principal prepaid)
  const principalPrepaid = Math.min(amount / (1 + fee), capital);
  const feePaid = principalPrepaid * fee;
  const leftoverAfterPayoff = Math.max(0, amount - principalPrepaid - feePaid);

  const save: Scenario = {
    debt: capital, savings: amount, interestPaid: 0, netInterest: 0, tax: 0,
    payment: currentPayment, paidOffAt: 0,
  };
  const prepayDebt = capital - principalPrepaid;
  const prepay: Scenario = {
    debt: prepayDebt, savings: leftoverAfterPayoff, interestPaid: 0, netInterest: 0, tax: 0,
    payment: input.strategy === 'payment' ? annuityPayment(prepayDebt, mortgageRateAt(1), n) : currentPayment,
    paidOffAt: 0,
  };
  const newPayment = input.strategy === 'payment' ? prepay.payment : currentPayment;

  const yearly: YearPoint[] = [];

  for (let k = 1; k <= n; k++) {
    const j = grossMonthlyRate(k);
    const rate = mortgageRateAt(k);
    const i = rate / 100 / 12;

    // Rate review: each loan keeps its remaining term and gets a new payment
    if (k > 1 && rate !== mortgageRateAt(k - 1)) {
      const prevRate = mortgageRateAt(k - 1);
      for (const s of [save, prepay]) {
        if (s.debt <= 0) continue;
        const term = input.strategy === 'term' && s === prepay
          ? periodsToRepay(s.debt, s.payment, prevRate, 12)
          : n - k + 1;
        if (isFinite(term)) s.payment = annuity(s.debt, rate, 12, term);
      }
    }
    // Both scenarios spend what the borrower would pay without prepaying
    const outlay = save.payment;

    for (const s of [save, prepay]) {
      // 1) Savings earn interest (taxed at payout)
      const gross = s.savings * j;
      s.tax += gross * tax;
      s.netInterest += gross * (1 - tax);
      s.savings += gross * (1 - tax);

      // 2) The borrower pays `outlay` every month in both scenarios:
      //    whatever doesn't go to the bank goes to savings.
      let toBank = 0;
      if (s.debt > 0) {
        const interest = s.debt * i;
        const due = Math.min(s.payment, s.debt + interest);
        s.interestPaid += interest;
        s.debt = s.debt + interest - due;
        toBank = due;
        if (s.debt < 1e-6) {
          s.debt = 0;
          s.paidOffAt = k;
        }
      }
      s.savings += outlay - toBank;
    }

    if (k % 12 === 0 || k === n) {
      yearly.push({
        year: Math.ceil(k / 12),
        advantage: (prepay.savings - prepay.debt) - (save.savings - save.debt),
      });
    }
  }

  const prepayFinalWorth = prepay.savings - prepay.debt;
  const saveFinalWorth = save.savings - save.debt;
  const advantage = prepayFinalWorth - saveFinalWorth;
  const monthsAfterPrepay = prepayDebt <= 0 ? 0 : (prepay.paidOffAt || n);

  return {
    currentPayment,
    principalPrepaid,
    feePaid,
    leftoverAfterPayoff,
    newPayment,
    monthsAfterPrepay,
    monthsSaved: input.strategy === 'term' ? n - monthsAfterPrepay : 0,
    mortgageInterestSaved: save.interestPaid - prepay.interestPaid,
    prepaySavingsInterest: prepay.netInterest,
    savingsGrossInterest: save.netInterest + save.tax,
    savingsTax: save.tax,
    savingsNetInterest: save.netInterest,
    prepayFinalWorth,
    saveFinalWorth,
    advantage,
    winner: Math.abs(advantage) < TIE_THRESHOLD ? 'tie' : advantage > 0 ? 'prepay' : 'save',
    yearly,
  };
}

/**
 * Savings TIN (constant, no promo) that makes both options end with the same net
 * worth. The advantage of prepaying decreases monotonically with the savings rate,
 * so a bisection is enough.
 */
export function findBreakEvenRate(input: PrepayVsSaveInput): number | null {
  if (input.amount <= 0 || input.remainingCapital <= 0 || input.remainingMonths <= 0) return null;
  const advantageAt = (rate: number) => runScenarios({ ...input, savingsRate: rate, promoMonths: 0 }).advantage;

  let lo = 0;
  let hi = 50;
  if (advantageAt(lo) <= 0 || advantageAt(hi) >= 0) return null;
  for (let iter = 0; iter < 60; iter++) {
    const mid = (lo + hi) / 2;
    if (advantageAt(mid) > 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}
