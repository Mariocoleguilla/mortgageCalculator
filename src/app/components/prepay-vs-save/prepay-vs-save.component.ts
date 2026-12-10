import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { combineLatest, Subscription } from 'rxjs';
import { MortgageService } from 'src/app/services/mortgage.service';
import { CurrencyService } from 'src/app/services/currency.service';
import { CurrencyConvertPipe } from 'src/app/pipes/currency-convert.pipe';
import { BackButtonComponent } from 'src/app/components/back-button/back-button.component';
import {
  annuityPayment,
  PrepayStrategy,
  PrepayVsSaveResult,
  simulatePrepayVsSave,
  YearPoint,
} from 'src/app/services/prepay-vs-save.calculator';
import {
  fixedPeriods, isVariableRate, rateForPeriod, totalPeriods, variableRate,
} from 'src/app/services/mortgage-schedule';

/** Inputs the user can edit. Amounts are stored in EUR (the app's base currency). */
interface PrepayVsSaveForm {
  remainingCapital: number | null;
  remainingMonths: number | null;
  mortgageRate: number | null;
  /** Variable/mixed mortgages still in the initial period: rate after the review and months until it. */
  mortgageRateAfter: number | null;
  rateChangeMonth: number | null;
  amount: number | null;
  strategy: PrepayStrategy;
  prepaymentFee: number | null;
  savingsRate: number | null;
  taxRate: number;
  hasPromo: boolean;
  promoMonths: number | null;
  rateAfterPromo: number | null;
}

interface ChartBar {
  year: number;
  value: number;
  x: number;
  width: number;
  path: string;
  positive: boolean;
}

const SESSION_KEY = 'mortgagePrepayVsSave';

/**
 * Fields that describe the mortgage today. They always come from the mortgage data and
 * the installment selected in the amortization table, so they are never persisted here.
 */
const MORTGAGE_FIELDS = ['remainingCapital', 'remainingMonths', 'mortgageRate', 'mortgageRateAfter', 'rateChangeMonth'] as const;
type UserFields = Omit<PrepayVsSaveForm, typeof MORTGAGE_FIELDS[number]>;

// Spanish tax brackets for savings income (base del ahorro, 2025)
export const SAVINGS_TAX_BRACKETS = [
  { rate: 19, label: '19 % (hasta 6.000 €)' },
  { rate: 21, label: '21 % (6.000 – 50.000 €)' },
  { rate: 23, label: '23 % (50.000 – 200.000 €)' },
  { rate: 27, label: '27 % (200.000 – 300.000 €)' },
  { rate: 30, label: '30 % (más de 300.000 €)' },
  { rate: 0, label: 'Sin impuestos' },
];

@Component({
  selector: 'app-prepay-vs-save',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, CurrencyConvertPipe, BackButtonComponent],
  templateUrl: './prepay-vs-save.component.html',
  styleUrls: ['./prepay-vs-save.component.sass'],
})
export class PrepayVsSaveComponent implements OnInit, AfterViewInit, OnDestroy {
  readonly taxBrackets = SAVINGS_TAX_BRACKETS;

  /** The mortgage is variable/mixed, and its rate will still change during the remaining term. */
  isVariable = false;
  hasRateChange = false;

  form: PrepayVsSaveForm = {
    remainingCapital: null,
    remainingMonths: null,
    mortgageRate: null,
    mortgageRateAfter: null,
    rateChangeMonth: null,
    amount: null,
    strategy: 'term',
    prepaymentFee: 0,
    savingsRate: null,
    taxRate: 19,
    hasPromo: false,
    promoMonths: 12,
    rateAfterPromo: null,
  };

  /** Where the remaining capital/term were taken from, for the hint under the inputs. */
  source: 'installment' | 'start' | 'custom' = 'start';
  sourcePeriod: number | null = null;

  /** Formatted (thousand separators) values shown in the amount inputs, in the active currency. */
  formattedCapital = '';
  formattedAmount = '';

  result: PrepayVsSaveResult | null = null;

  // ---- Chart ----
  @ViewChild('chartHost') chartHost?: ElementRef<HTMLElement>;
  chartWidth = 640;
  readonly chartHeight = 220;
  readonly chartPad = { top: 12, right: 8, bottom: 28, left: 64 };
  bars: ChartBar[] = [];
  yTicks: { y: number; value: number }[] = [];
  zeroY = 0;
  xLabelEvery = 5;
  hoveredBar: ChartBar | null = null;
  private resizeObserver?: ResizeObserver;

  private subs = new Subscription();

  constructor(
    private mortgageService: MortgageService,
    private currencyService: CurrencyService,
    private router: Router,
    private zone: NgZone,
  ) {}

  ngOnInit(): void {
    const mortgage = this.mortgageService.formData.value;
    if (!mortgage?.amount) {
      this.router.navigate(['/home']);
      return;
    }

    // The user's own inputs (amount, account...) survive navigation within the session
    this.form = { ...this.form, ...this.loadSaved() };
    if (this.form.amount === null) {
      this.form.amount = Math.min(10000, mortgage.amount);
    }
    if (this.form.savingsRate === null) {
      this.form.savingsRate = 2;
    }

    // Today's situation follows the mortgage and the selected installment, also when
    // they change later (picked in the table, cleared in the header, loaded from the cloud)
    this.subs.add(
      combineLatest([this.mortgageService.formData$, this.mortgageService.selectedInstallment$])
        .subscribe(([data]) => {
          if (!data?.amount) {
            this.router.navigate(['/home']);
            return;
          }
          this.applyMortgageSituation();
          this.refreshFormattedAmounts();
          this.recalculate();
        })
    );

    // Re-format the amount inputs when the display currency changes
    this.subs.add(this.currencyService.exchangeRate$.subscribe(() => this.refreshFormattedAmounts()));
  }

  ngAfterViewInit(): void {
    const host = this.chartHost?.nativeElement;
    if (!host || typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(entries => {
      const width = Math.round(entries[0].contentRect.width);
      if (width > 0 && width !== this.chartWidth) {
        this.zone.run(() => {
          this.chartWidth = width;
          this.buildChart();
        });
      }
    });
    this.resizeObserver.observe(host);
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.resizeObserver?.disconnect();
  }

  // ---------------------------------------------------------------------------
  // Prefill
  // ---------------------------------------------------------------------------

  /** Takes today's situation from the selected installment (amortization table) or the mortgage start. */
  applyMortgageSituation(): void {
    const mortgage = this.mortgageService.formData.value;
    const periodsPerYear = mortgage.periodsPerYear || 12;
    // The comparison works with monthly payments; quarterly/annual mortgages are converted to months
    const totalMonths = Math.round(mortgage.years * 12);
    const installment = this.mortgageService.selectedInstallment.value;

    // Variable/mixed: today's rate, and the future one if the initial period hasn't ended yet
    const paid = installment?.period ?? 0;
    const fixed = fixedPeriods(mortgage);
    this.isVariable = isVariableRate(mortgage);
    this.hasRateChange = this.isVariable && paid < fixed && fixed < totalPeriods(mortgage);
    this.form.mortgageRate = rateForPeriod(mortgage, paid + 1);
    this.form.mortgageRateAfter = this.hasRateChange ? variableRate(mortgage) : null;
    this.form.rateChangeMonth = this.hasRateChange ? Math.round((fixed - paid) * (12 / periodsPerYear)) : null;
    if (installment) {
      this.form.remainingCapital = round2(installment.remainingCapital);
      this.form.remainingMonths = Math.round((mortgage.years * periodsPerYear - installment.period) * (12 / periodsPerYear));
      this.source = 'installment';
      this.sourcePeriod = installment.period;
    } else {
      this.form.remainingCapital = mortgage.amount;
      this.form.remainingMonths = totalMonths;
      this.source = 'start';
      this.sourcePeriod = null;
    }
  }

  /** Opens the amortization table; picking a row brings the user back here. */
  goToTable(): void {
    this.mortgageService.pendingSimulatorRoute = '/prepay-vs-save';
    this.router.navigate(['/table']);
  }

  resetToMortgage(): void {
    this.applyMortgageSituation();
    this.refreshFormattedAmounts();
    this.recalculate();
  }

  // ---------------------------------------------------------------------------
  // Inputs
  // ---------------------------------------------------------------------------

  onCapitalInput(event: Event): void {
    this.form.remainingCapital = this.readAmountInput(event, v => this.formattedCapital = v);
    this.source = 'custom';
    this.recalculate();
  }

  onAmountInput(event: Event): void {
    this.form.amount = this.readAmountInput(event, v => this.formattedAmount = v);
    this.recalculate();
  }

  onFieldChange(markCustom = false): void {
    if (markCustom) this.source = 'custom';
    this.recalculate();
  }

  setStrategy(strategy: PrepayStrategy): void {
    this.form.strategy = strategy;
    this.recalculate();
  }

  /** Parses a "180.000"-style input in the active currency, re-formats it and returns the EUR value. */
  private readAmountInput(event: Event, setFormatted: (v: string) => void): number | null {
    const input = event.target as HTMLInputElement;
    const digits = input.value.replace(/\D/g, '');
    const value = digits ? parseInt(digits, 10) : null;
    const formatted = value === null ? '' : value.toLocaleString('de-DE');
    setFormatted(formatted);

    // Keep the caret next to the same digit after re-formatting
    const digitsBeforeCaret = input.value.slice(0, input.selectionStart ?? input.value.length).replace(/\D/g, '').length;
    input.value = formatted;
    let caret = 0;
    for (let seen = 0; caret < formatted.length && seen < digitsBeforeCaret; caret++) {
      if (/\d/.test(formatted[caret])) seen++;
    }
    input.setSelectionRange(caret, caret);

    return value === null ? null : this.currencyService.convertToBase(value);
  }

  private refreshFormattedAmounts(): void {
    const rate = this.currencyService.exchangeRate;
    const fmt = (eur: number | null) => eur === null ? '' : Math.round(eur * rate).toLocaleString('de-DE');
    this.formattedCapital = fmt(this.form.remainingCapital);
    this.formattedAmount = fmt(this.form.amount);
  }

  // ---------------------------------------------------------------------------
  // Derived values
  // ---------------------------------------------------------------------------

  get currencySymbol(): string {
    return this.currencyService.currentCurrency.symbol;
  }

  /** Monthly payment implied by the capital/term/rate the user entered. */
  get impliedPayment(): number | null {
    const { remainingCapital, remainingMonths, mortgageRate } = this.form;
    if (!remainingCapital || !remainingMonths || mortgageRate === null) return null;
    return annuityPayment(remainingCapital, mortgageRate, remainingMonths);
  }

  get remainingTermLabel(): string {
    return formatMonths(this.form.remainingMonths ?? 0);
  }

  get monthsSavedLabel(): string {
    return formatMonths(this.result?.monthsSaved ?? 0);
  }

  get netSavingsRate(): number {
    return (this.form.savingsRate ?? 0) * (1 - this.form.taxRate / 100);
  }

  get exceedsDebt(): boolean {
    return !!this.result && !!this.form.amount && this.result.leftoverAfterPayoff > 0;
  }

  get isValid(): boolean {
    const f = this.form;
    return !!f.remainingCapital && f.remainingCapital > 0
      && !!f.remainingMonths && f.remainingMonths >= 1
      && f.mortgageRate !== null && f.mortgageRate >= 0
      && (!this.hasRateChange || (f.mortgageRateAfter !== null && f.mortgageRateAfter >= 0
        && f.rateChangeMonth !== null && f.rateChangeMonth >= 0))
      && !!f.amount && f.amount > 0
      && f.savingsRate !== null && f.savingsRate >= 0
      && (!f.hasPromo || (!!f.promoMonths && f.promoMonths > 0 && f.rateAfterPromo !== null && f.rateAfterPromo >= 0));
  }

  // ---------------------------------------------------------------------------
  // Simulation
  // ---------------------------------------------------------------------------

  recalculate(): void {
    this.save();
    if (!this.isValid) {
      this.result = null;
      this.bars = [];
      return;
    }
    const f = this.form;
    this.result = simulatePrepayVsSave({
      remainingCapital: f.remainingCapital!,
      remainingMonths: Math.round(f.remainingMonths!),
      mortgageRate: f.mortgageRate!,
      mortgageRateAfter: this.hasRateChange ? f.mortgageRateAfter : null,
      rateChangeMonth: this.hasRateChange ? f.rateChangeMonth : null,
      amount: f.amount!,
      savingsRate: f.savingsRate!,
      taxRate: f.taxRate,
      prepaymentFee: f.prepaymentFee ?? 0,
      strategy: f.strategy,
      promoMonths: f.hasPromo ? f.promoMonths : null,
      rateAfterPromo: f.hasPromo ? f.rateAfterPromo : null,
    });
    this.buildChart();
  }

  // ---------------------------------------------------------------------------
  // Chart (diverging bars: advantage of prepaying at the end of each year)
  // ---------------------------------------------------------------------------

  private buildChart(): void {
    const data: YearPoint[] = this.result?.yearly ?? [];
    this.hoveredBar = null;
    if (!data.length) {
      this.bars = [];
      this.yTicks = [];
      return;
    }

    const { top, right, bottom, left } = this.chartPad;
    const plotW = Math.max(this.chartWidth - left - right, 10);
    const plotH = this.chartHeight - top - bottom;

    const values = data.map(d => d.advantage);
    const ticks = niceTicks(Math.min(0, ...values), Math.max(0, ...values));
    const min = ticks[0];
    const max = ticks[ticks.length - 1];
    const y = (v: number) => top + ((max - v) / (max - min || 1)) * plotH;
    this.zeroY = y(0);
    this.yTicks = ticks.map(value => ({ value, y: y(value) }));

    const slot = plotW / data.length;
    const gap = Math.min(2, slot * 0.2); // 2px surface gap between bars
    const width = Math.max(slot - gap, 1);
    const radius = Math.min(4, width / 2);

    this.bars = data.map((d, idx) => {
      const x = left + idx * slot + gap / 2;
      const yValue = y(d.advantage);
      return {
        year: d.year,
        value: d.advantage,
        x,
        width,
        positive: d.advantage >= 0,
        path: barPath(x, width, this.zeroY, yValue, radius),
      };
    });

    // Label roughly every 5 years on wide charts, fewer on phones
    const maxLabels = Math.max(2, Math.floor(plotW / 44));
    this.xLabelEvery = Math.max(1, Math.ceil(data.length / maxLabels));
  }

  /** First and last year always; in between every `xLabelEvery` years, skipping any too close to the last one. */
  showXLabel(bar: ChartBar, index: number): boolean {
    const last = this.bars.length - 1;
    if (index === 0 || index === last) return true;
    return bar.year % this.xLabelEvery === 0 && this.bars[last].year - bar.year >= Math.ceil(this.xLabelEvery * 0.6);
  }

  /** Compact axis labels in the active currency: "12 k€", "-3 k€". */
  formatAxis(eur: number): string {
    const value = eur * this.currencyService.exchangeRate;
    const symbol = this.currencyService.currentCurrency.symbol;
    if (value === 0) return `0 ${symbol}`;
    const abs = Math.abs(value);
    if (abs >= 1_000_000) return `${(value / 1_000_000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} M${symbol}`;
    if (abs >= 1_000) return `${(value / 1_000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} k${symbol}`;
    return `${Math.round(value).toLocaleString('es-ES')} ${symbol}`;
  }

  tooltipLeft(bar: ChartBar): number {
    const center = bar.x + bar.width / 2;
    return Math.min(Math.max(center, 80), this.chartWidth - 80);
  }

  // ---------------------------------------------------------------------------
  // Persistence (per browser session, like the rest of the simulators)
  // ---------------------------------------------------------------------------

  private save(): void {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify(withoutMortgageFields(this.form)));
    } catch { /* storage unavailable: nothing to persist */ }
  }

  private loadSaved(): Partial<UserFields> {
    try {
      const raw = sessionStorage.getItem(SESSION_KEY);
      // Older versions stored the mortgage fields too: drop them
      return raw ? withoutMortgageFields(JSON.parse(raw)) : {};
    } catch {
      return {};
    }
  }
}

function withoutMortgageFields<T extends object>(form: T): Partial<UserFields> {
  const copy: any = { ...form };
  for (const field of MORTGAGE_FIELDS) delete copy[field];
  return copy;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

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

/** Bar from the zero line to `yValue` with rounded corners only on the data end. */
function barPath(x: number, w: number, zeroY: number, yValue: number, r: number): string {
  const h = Math.abs(zeroY - yValue);
  if (h < 0.5) return `M${x},${zeroY}h${w}`;
  const rr = Math.min(r, h);
  if (yValue < zeroY) {
    // Positive: grows upwards, rounded top
    return `M${x},${zeroY}V${yValue + rr}Q${x},${yValue} ${x + rr},${yValue}H${x + w - rr}Q${x + w},${yValue} ${x + w},${yValue + rr}V${zeroY}Z`;
  }
  // Negative: grows downwards, rounded bottom
  return `M${x},${zeroY}V${yValue - rr}Q${x},${yValue} ${x + rr},${yValue}H${x + w - rr}Q${x + w},${yValue} ${x + w},${yValue - rr}V${zeroY}Z`;
}
