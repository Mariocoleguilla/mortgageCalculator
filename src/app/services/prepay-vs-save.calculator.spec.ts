import { annuityPayment, findBreakEvenRate, PrepayVsSaveInput, simulatePrepayVsSave } from './prepay-vs-save.calculator';

describe('prepay-vs-save calculator', () => {
  // 150.000 € left over 25 years at 2,5 %; 20.000 € available; account at 2 % TIN, 19 % tax
  const base: PrepayVsSaveInput = {
    remainingCapital: 150000,
    remainingMonths: 300,
    mortgageRate: 2.5,
    amount: 20000,
    savingsRate: 2,
    taxRate: 19,
    prepaymentFee: 0,
    strategy: 'term',
  };

  describe('annuityPayment', () => {
    it('should match the standard French amortization formula', () => {
      expect(annuityPayment(180000, 2.5, 360)).toBeCloseTo(711.22, 2);
      expect(annuityPayment(150000, 2.5, 300)).toBeCloseTo(672.93, 2);
    });

    it('should split the principal evenly at 0 %', () => {
      expect(annuityPayment(12000, 0, 12)).toBe(1000);
    });

    it('should return 0 for an empty loan', () => {
      expect(annuityPayment(0, 3, 120)).toBe(0);
      expect(annuityPayment(1000, 3, 0)).toBe(0);
    });
  });

  for (const strategy of ['term', 'payment'] as const) {
    describe(`reduce ${strategy}`, () => {
      it('should favour prepaying when the net savings rate is below the mortgage rate', () => {
        const r = simulatePrepayVsSave({ ...base, strategy });
        expect(r.winner).toBe('prepay');
        expect(r.advantage).toBeGreaterThan(0);
      });

      it('should favour saving when the net savings rate is above the mortgage rate', () => {
        const r = simulatePrepayVsSave({ ...base, strategy, savingsRate: 4 });
        expect(r.winner).toBe('save');
        expect(r.advantage).toBeLessThan(0);
      });

      it('should be a draw when net savings rate equals the mortgage rate', () => {
        const r = simulatePrepayVsSave({ ...base, strategy, savingsRate: 2.5, taxRate: 0 });
        expect(r.winner).toBe('tie');
        expect(Math.abs(r.advantage)).toBeLessThan(0.01);
      });

      it('should find the break-even rate at mortgage rate / (1 − tax)', () => {
        const r = simulatePrepayVsSave({ ...base, strategy });
        expect(r.breakEvenSavingsRate!).toBeCloseTo(2.5 / 0.81, 3);
        const atBreakEven = simulatePrepayVsSave({ ...base, strategy, savingsRate: r.breakEvenSavingsRate! });
        expect(Math.abs(atBreakEven.advantage)).toBeLessThan(0.01);
      });

      it('should end with the loan repaid in both scenarios', () => {
        const r = simulatePrepayVsSave({ ...base, strategy });
        // Net worth at the end == money in the account (no debt left)
        expect(r.saveFinalWorth).toBeCloseTo(base.amount + r.savingsNetInterest, 6);
        expect(r.yearly[r.yearly.length - 1].advantage).toBeCloseTo(r.advantage, 6);
      });
    });
  }

  it('should shorten the term keeping the same payment', () => {
    const r = simulatePrepayVsSave(base);
    expect(r.newPayment).toBeCloseTo(r.currentPayment, 6);
    expect(r.monthsSaved).toBeGreaterThan(0);
    expect(r.monthsAfterPrepay + r.monthsSaved).toBe(300);
    expect(r.mortgageInterestSaved).toBeGreaterThan(0);
  });

  it('should lower the payment keeping the same term', () => {
    const r = simulatePrepayVsSave({ ...base, strategy: 'payment' });
    expect(r.newPayment).toBeCloseTo(annuityPayment(130000, 2.5, 300), 6);
    expect(r.monthsSaved).toBe(0);
  });

  it('should save more mortgage interest by reducing the term than the payment', () => {
    const term = simulatePrepayVsSave(base);
    const payment = simulatePrepayVsSave({ ...base, strategy: 'payment' });
    expect(term.mortgageInterestSaved).toBeGreaterThan(payment.mortgageInterestSaved);
  });

  it('should apply taxes to savings interest', () => {
    const r = simulatePrepayVsSave(base);
    expect(r.savingsTax).toBeCloseTo(r.savingsGrossInterest * 0.19, 6);
    expect(r.savingsNetInterest).toBeCloseTo(r.savingsGrossInterest - r.savingsTax, 6);
  });

  it('should deduct the early repayment fee from the amount prepaid', () => {
    const noFee = simulatePrepayVsSave(base);
    const withFee = simulatePrepayVsSave({ ...base, prepaymentFee: 2 });
    expect(withFee.principalPrepaid + withFee.feePaid).toBeCloseTo(20000, 6);
    expect(withFee.feePaid).toBeCloseTo(withFee.principalPrepaid * 0.02, 6);
    expect(withFee.advantage).toBeLessThan(noFee.advantage);
  });

  it('should cap the prepayment at the outstanding debt and keep the rest', () => {
    const r = simulatePrepayVsSave({ ...base, amount: 200000 });
    expect(r.principalPrepaid).toBe(150000);
    expect(r.leftoverAfterPayoff).toBeCloseTo(50000, 6);
    expect(r.monthsAfterPrepay).toBe(0);
    expect(r.monthsSaved).toBe(300);
  });

  it('should switch to the post-promo rate after the promotional period', () => {
    // 4 % beats the mortgage at first, but 0,5 % afterwards makes prepaying win in the end
    const r = simulatePrepayVsSave({ ...base, savingsRate: 4, promoMonths: 12, rateAfterPromo: 0.5 });
    expect(r.yearly[0].advantage).toBeLessThan(0);
    expect(r.winner).toBe('prepay');
    const noPromo = simulatePrepayVsSave({ ...base, savingsRate: 4 });
    expect(noPromo.winner).toBe('save');
  });

  it('should report one point per year, including a partial last year', () => {
    expect(simulatePrepayVsSave(base).yearly.length).toBe(25);
    const r = simulatePrepayVsSave({ ...base, remainingMonths: 30 });
    expect(r.yearly.map(y => y.year)).toEqual([1, 2, 3]);
  });

  describe('variable mortgage (rate review)', () => {
    it('should give the same result when the rate does not actually change', () => {
      const same = simulatePrepayVsSave({ ...base, mortgageRateAfter: base.mortgageRate, rateChangeMonth: 12 });
      const plain = simulatePrepayVsSave(base);
      expect(same.advantage).toBeCloseTo(plain.advantage, 6);
    });

    it('should make prepaying worth more when the rate goes up', () => {
      const up = simulatePrepayVsSave({ ...base, mortgageRateAfter: base.mortgageRate + 2, rateChangeMonth: 12 });
      const plain = simulatePrepayVsSave(base);
      expect(up.advantage).toBeGreaterThan(plain.advantage);
      expect(up.mortgageInterestSaved).toBeGreaterThan(plain.mortgageInterestSaved);
      expect(up.breakEvenSavingsRate!).toBeGreaterThan(plain.breakEvenSavingsRate!);
    });

    it('should still repay both loans by the end of the term', () => {
      for (const strategy of ['term', 'payment'] as const) {
        const r = simulatePrepayVsSave({ ...base, strategy, mortgageRateAfter: 4, rateChangeMonth: 6 });
        expect(r.saveFinalWorth).toBeGreaterThan(0);
        expect(r.monthsAfterPrepay).toBeLessThanOrEqual(base.remainingMonths);
      }
    });

    it('should ignore a review outside the remaining term', () => {
      const late = simulatePrepayVsSave({ ...base, mortgageRateAfter: 9, rateChangeMonth: base.remainingMonths });
      expect(late.advantage).toBeCloseTo(simulatePrepayVsSave(base).advantage, 6);
    });
  });

  it('should return no break-even rate for invalid inputs', () => {
    expect(findBreakEvenRate({ ...base, amount: 0 })).toBeNull();
    expect(findBreakEvenRate({ ...base, remainingMonths: 0 })).toBeNull();
  });
});
