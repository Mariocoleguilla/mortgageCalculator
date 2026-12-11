import { FormMortgage } from '../models/form-mortgage/form-mortgage.module';
import {
  annuity, buildSchedule, fixedPeriods, paymentAfter, positionForCapital, rateForPeriod, rateSteps, rateSummary,
  rateTypeOf, runFrom, variableRate,
} from './mortgage-schedule';
import { SAMPLE_MORTGAGE, SAMPLE_VARIABLE_MORTGAGE } from 'src/testing/test-providers';

describe('mortgage-schedule', () => {
  const fixed: FormMortgage = { ...SAMPLE_MORTGAGE, rateType: 'fixed' };
  const variable: FormMortgage = { ...SAMPLE_VARIABLE_MORTGAGE };
  const mixed: FormMortgage = { ...SAMPLE_VARIABLE_MORTGAGE, rateType: 'mixed', fixedYears: 10 };

  const sum = (rows: { fees: number }[]) => rows.reduce((s, r) => s + r.fees, 0);

  describe('annuity', () => {
    it('should match the standard annuity formula', () => {
      expect(annuity(180000, 2.5, 12, 360)).toBeCloseTo(711.22, 2);
      expect(annuity(100000, 3, 12, 300)).toBeCloseTo(474.21, 2);
    });

    it('should split the principal evenly when the rate is 0 %', () => {
      expect(annuity(120000, 0, 12, 120)).toBe(1000);
    });
  });

  describe('fixed mortgages', () => {
    it('should keep the same payment and rate for the whole term', () => {
      const rows = buildSchedule(fixed);
      expect(rows.length).toBe(360);
      expect(rows[0].monthlyFee).toBeCloseTo(711.22, 2);
      expect(rows[359].monthlyFee).toBeCloseTo(711.22, 2);
      expect(rows.every(r => r.rate === 2.5)).toBeTrue();
      expect(rows[359].remainingCapital).toBe(0);
      expect(sum(rows)).toBeCloseTo(76038.34, 0);
    });

    it('should treat data saved without a rate type as fixed', () => {
      expect(rateTypeOf(SAMPLE_MORTGAGE)).toBe('fixed');
      expect(buildSchedule(SAMPLE_MORTGAGE as FormMortgage).length).toBe(360);
      expect(rateSteps(SAMPLE_MORTGAGE as FormMortgage)).toEqual([{ fromPeriod: 1, rate: 2.5 }]);
    });
  });

  describe('variable mortgages', () => {
    it('should apply the initial rate, then Euribor + spread', () => {
      expect(fixedPeriods(variable)).toBe(12);
      expect(variableRate(variable)).toBe(2.95);
      expect(rateForPeriod(variable, 12)).toBe(2);
      expect(rateForPeriod(variable, 13)).toBe(2.95);
      expect(rateSteps(variable)).toEqual([{ fromPeriod: 1, rate: 2 }, { fromPeriod: 13, rate: 2.95 }]);
    });

    it('should recalculate the payment at the review for the remaining term', () => {
      const rows = buildSchedule(variable);
      const initial = annuity(180000, 2, 12, 360);
      expect(rows.length).toBe(360);
      expect(rows[0].monthlyFee).toBeCloseTo(initial, 6);
      expect(rows[11].monthlyFee).toBeCloseTo(initial, 6);
      // Payment 13: what's left after a year, repaid in the remaining 348 months at 2,95 %
      expect(rows[12].monthlyFee).toBeCloseTo(annuity(rows[11].remainingCapital, 2.95, 12, 348), 6);
      expect(rows[12].monthlyFee).toBeGreaterThan(rows[11].monthlyFee);
      expect(rows[359].monthlyFee).toBeCloseTo(rows[12].monthlyFee, 6);
      expect(rows[359].remainingCapital).toBe(0);
    });

    it('should start at Euribor + spread when there is no initial period', () => {
      const rows = buildSchedule({ ...variable, fixedYears: 0, interestRate: 2.95 });
      expect(rows.every(r => r.rate === 2.95)).toBeTrue();
      expect(rows[0].monthlyFee).toBeCloseTo(annuity(180000, 2.95, 12, 360), 6);
    });

    it('should never charge a negative rate', () => {
      expect(variableRate({ ...variable, euribor: -1, spread: 0.5 })).toBe(0);
    });

    it('should handle quarterly payments', () => {
      const rows = buildSchedule({ ...variable, periodsPerYear: 4 });
      expect(rows.length).toBe(120);
      expect(rows[3].rate).toBe(2);
      expect(rows[4].rate).toBe(2.95);
      expect(rows[119].remainingCapital).toBe(0);
    });

    it('should summarize the rate', () => {
      expect(rateSummary(fixed)).toBe('2,5 %');
      expect(rateSummary(variable)).toBe('2 % → 2,95 %');
    });
  });

  describe('mixed mortgages', () => {
    it('should keep the fixed rate for the fixed years', () => {
      const rows = buildSchedule(mixed);
      expect(rows[119].rate).toBe(2);
      expect(rows[120].rate).toBe(2.95);
      expect(rows[120].monthlyFee).toBeCloseTo(annuity(rows[119].remainingCapital, 2.95, 12, 240), 6);
      expect(rows[359].remainingCapital).toBe(0);
    });
  });

  describe('runFrom', () => {
    it('should reproduce the schedule from any installment', () => {
      const rows = buildSchedule(variable);
      const k = 6;
      const run = runFrom(variable, k, rows[k - 1].remainingCapital, paymentAfter(rows, k));
      expect(run.periods).toBeCloseTo(354, 6);
      expect(run.interest).toBeCloseTo(sum(rows.slice(k)), 4);
    });

    it('should shorten the loan after a prepayment and keep the shorter term at the review', () => {
      const rows = buildSchedule(variable);
      const k = 6;
      const payment = paymentAfter(rows, k);
      const before = runFrom(variable, k, rows[k - 1].remainingCapital, payment);
      const after = runFrom(variable, k, rows[k - 1].remainingCapital - 20000, payment, 0, true);

      expect(after.periods).toBeLessThan(before.periods);
      expect(after.interest).toBeLessThan(before.interest);
      // Same payment until the review…
      expect(after.rows[0].monthlyFee).toBeCloseTo(payment, 6);
      // …then a new one at 2,95 % for the (shortened) remaining term, which repays the loan
      const review = after.rows.find(r => r.period === 13)!;
      expect(review.rate).toBe(2.95);
      expect(review.monthlyFee).toBeGreaterThan(payment);
      expect(after.rows[after.rows.length - 1].remainingCapital).toBe(0);
    });

    it('should repay sooner with a recurring extra payment', () => {
      const rows = buildSchedule(fixed);
      const before = runFrom(fixed, 0, 180000, rows[0].monthlyFee);
      const after = runFrom(fixed, 0, 180000, rows[0].monthlyFee, 200);
      expect(before.periods).toBeCloseTo(360, 6);
      expect(after.periods).toBeLessThan(270);
      expect(after.interest).toBeLessThan(before.interest);
    });
  });

  describe('positionForCapital', () => {
    it('should find where the loan stands for a given outstanding capital', () => {
      const rows = buildSchedule(variable);
      expect(positionForCapital(rows, 180000).startPeriod).toBe(0);
      const pos = positionForCapital(rows, rows[29].remainingCapital);
      expect(pos.startPeriod).toBe(30);
      expect(pos.payment).toBeCloseTo(rows[30].monthlyFee, 6);
    });
  });
});
