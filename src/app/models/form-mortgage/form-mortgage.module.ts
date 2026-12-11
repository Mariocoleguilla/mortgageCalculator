/** fixed: one rate for the whole term · variable: initial rate, then Euribor + spread · mixed: fixed years, then Euribor + spread. */
export type RateType = 'fixed' | 'variable' | 'mixed';

export interface FormMortgage {
  years: number;
  periodsPerYear: number;
  /** Fixed rate (TIN, %). For variable/mixed mortgages: the rate of the initial fixed period. */
  interestRate: number;
  amount: number;
  /** Missing on data saved before variable rates were supported → treated as 'fixed'. */
  rateType?: RateType;
  /** Years at `interestRate` before switching to Euribor + spread (variable/mixed only). */
  fixedYears?: number;
  /** Spread over Euribor (diferencial), in percentage points. */
  spread?: number;
  /** Euribor assumed for the variable period (constant), in %. */
  euribor?: number;
}
