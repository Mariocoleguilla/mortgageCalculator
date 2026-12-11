import { AfterViewInit, Component, ElementRef, NgZone, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { combineLatest, Subscription } from 'rxjs';
import { FormMortgage } from 'src/app/models/form-mortgage/form-mortgage.module';
import { MortgageService } from 'src/app/services/mortgage.service';
import { CurrencyService } from 'src/app/services/currency.service';
import { CurrencyConvertPipe } from 'src/app/pipes/currency-convert.pipe';
import { BackButtonComponent } from 'src/app/components/back-button/back-button.component';
import { AmountInputDirective } from 'src/app/shared/amount-input.directive';
import { formatPeriods, niceTicks } from 'src/app/shared/format';
import {
  annuity, buildSchedule, fixedPeriods, isVariableRate, paymentAfter, positionForCapital, rateForPeriod,
  runFrom, RunResult, ScheduleRow, totalPeriods, variableFormula,
} from 'src/app/services/mortgage-schedule';

/** One extra payment now, or the same extra amount with every installment. */
export type PrepaymentKind = 'single' | 'recurring';
/** What a one-off prepayment reduces: the remaining term (same payment) or the payment (same term). */
export type PrepaymentStrategy = 'term' | 'payment';

export interface ScenarioSummary {
  /** Payment of the next installment (base payment + recurring extra). */
  payment: number;
  /** Installments left (the last, partial one counts as a fraction). */
  periods: number;
  interest: number;
  /** Everything still to pay: capital + interest (+ the prepayment itself). */
  total: number;
}

export interface SimulationResult {
  before: ScenarioSummary;
  after: ScenarioSummary;
  interestSaved: number;
  periodsSaved: number;
  /** Total extra money put in (lump sum, or the recurring extra over the new term). */
  extraPaid: number;
  /** The lump sum cancels the whole debt. */
  paidOff: boolean;
}

interface ChartLine { path: string; endX: number; endY: number }

@Component({
  selector: 'app-prepayment-simulator',
  standalone: true,
  imports: [CommonModule, FormsModule, CurrencyConvertPipe, BackButtonComponent, AmountInputDirective],
  templateUrl: './prepayment-simulator.component.html',
  styleUrls: ['./prepayment-simulator.component.sass'],
})
export class PrepaymentSimulatorComponent implements OnInit, AfterViewInit, OnDestroy {
  mortgage: FormMortgage | null = null;
  schedule: ScheduleRow[] = [];

  kind: PrepaymentKind = 'single';
  strategy: PrepaymentStrategy = 'term';
  /** Amounts in EUR. */
  extra: number | null = null;
  capital: number | null = null;

  /** Where the outstanding capital comes from. */
  source: 'installment' | 'start' | 'custom' = 'start';
  sourcePeriod: number | null = null;

  result: SimulationResult | null = null;

  // ---- Chart: outstanding capital with and without prepaying ----
  @ViewChild('chartHost') chartHost?: ElementRef<HTMLElement>;
  chartWidth = 640;
  readonly chartHeight = 220;
  readonly pad = { top: 12, right: 12, bottom: 28, left: 64 };
  beforeLine: ChartLine | null = null;
  afterLine: ChartLine | null = null;
  yTicks: { y: number; value: number }[] = [];
  xTicks: { x: number; label: string }[] = [];
  reviewX: number | null = null;
  private beforeRun: RunResult | null = null;
  private afterRun: RunResult | null = null;
  private resizeObserver?: ResizeObserver;

  private readonly subs = new Subscription();

  constructor(
    private readonly mortgageService: MortgageService,
    private readonly currencyService: CurrencyService,
    private readonly router: Router,
    private readonly route: ActivatedRoute,
    private readonly zone: NgZone,
  ) {}

  ngOnInit(): void {
    if (this.route.snapshot.queryParamMap.get('modo') === 'periodico') this.kind = 'recurring';

    // Follow the mortgage and the selected installment (table, header, cloud sync)
    this.subs.add(
      combineLatest([this.mortgageService.formData$, this.mortgageService.selectedInstallment$])
        .subscribe(([mortgage]) => {
          if (!mortgage?.amount) {
            this.router.navigate(['/home']);
            return;
          }
          this.mortgage = mortgage;
          this.schedule = buildSchedule(mortgage);
          this.applySituation();
          this.recalculate();
        })
    );
  }

  ngAfterViewInit(): void {
    if (typeof ResizeObserver === 'undefined') return;
    this.resizeObserver = new ResizeObserver(entries => {
      const width = Math.round(entries[0].contentRect.width);
      if (width > 0 && width !== this.chartWidth) {
        this.zone.run(() => {
          this.chartWidth = width;
          this.buildChart();
        });
      }
    });
    // The chart only exists once there is a result, so observe its container lazily
    this.observeChart();
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
    this.resizeObserver?.disconnect();
  }

  // ---------------------------------------------------------------------------
  // Situation
  // ---------------------------------------------------------------------------

  /** Outstanding capital from the selected installment, or the whole loan. */
  applySituation(): void {
    const installment = this.mortgageService.selectedInstallment.value;
    if (installment) {
      this.capital = installment.remainingCapital;
      this.source = 'installment';
      this.sourcePeriod = installment.period;
    } else {
      this.capital = this.mortgage!.amount;
      this.source = 'start';
      this.sourcePeriod = null;
    }
  }

  /** Payments already made and next base payment, for the capital shown. */
  get position(): { startPeriod: number; payment: number } {
    if (this.source === 'installment' && this.sourcePeriod !== null) {
      return { startPeriod: this.sourcePeriod, payment: paymentAfter(this.schedule, this.sourcePeriod) };
    }
    return positionForCapital(this.schedule, this.capital ?? 0);
  }

  get periodsPerYear(): number {
    return this.mortgage?.periodsPerYear || 12;
  }

  get isVariable(): boolean {
    return isVariableRate(this.mortgage);
  }

  get variableFormula(): string {
    return this.mortgage ? variableFormula(this.mortgage) : '';
  }

  /** Installment in which the variable rate starts, if it is still ahead. */
  get reviewPeriod(): number | null {
    if (!this.mortgage || !this.isVariable) return null;
    const fixed = fixedPeriods(this.mortgage);
    return fixed > this.position.startPeriod && fixed < totalPeriods(this.mortgage) ? fixed + 1 : null;
  }

  formatPeriods(periods: number): string {
    return formatPeriods(periods, this.periodsPerYear);
  }

  get perPeriodLabel(): string {
    switch (this.periodsPerYear) {
      case 12: return 'al mes';
      case 4: return 'al trimestre';
      case 2: return 'al semestre';
      case 1: return 'al año';
      default: return 'por cuota';
    }
  }

  goToTable(): void {
    this.mortgageService.pendingSimulatorRoute = '/simulator';
    this.router.navigate(['/table']);
  }

  resetCapital(): void {
    this.applySituation();
    this.recalculate();
  }

  // ---------------------------------------------------------------------------
  // Inputs
  // ---------------------------------------------------------------------------

  onCapitalChange(): void {
    this.source = 'custom';
    this.sourcePeriod = null;
    this.recalculate();
  }

  setKind(kind: PrepaymentKind): void {
    this.kind = kind;
    this.router.navigate([], { queryParams: { modo: kind === 'recurring' ? 'periodico' : null }, replaceUrl: true });
    this.recalculate();
  }

  setStrategy(strategy: PrepaymentStrategy): void {
    this.strategy = strategy;
    this.recalculate();
  }

  // ---------------------------------------------------------------------------
  // Simulation
  // ---------------------------------------------------------------------------

  recalculate(): void {
    this.result = null;
    this.beforeRun = this.afterRun = null;
    const m = this.mortgage;
    const capital = this.capital ?? 0;
    if (!m || capital <= 0) { this.buildChart(); return; }

    const { startPeriod, payment } = this.position;
    const before = runFrom(m, startPeriod, capital, payment, 0, true);
    this.beforeRun = before;

    const extra = this.extra ?? 0;
    if (extra <= 0) { this.buildChart(); return; }

    let after: RunResult;
    let newPayment: number;
    let extraPaid: number;
    let paidOff = false;

    if (this.kind === 'single') {
      const prepaid = Math.min(extra, capital);
      const left = capital - prepaid;
      paidOff = left <= 0.005;
      extraPaid = prepaid;
      if (paidOff) {
        after = { periods: 0, interest: 0, firstPayment: 0, rows: [] };
        newPayment = 0;
      } else if (this.strategy === 'term') {
        // Same payment, the loan ends earlier
        after = runFrom(m, startPeriod, left, payment, 0, true);
        newPayment = payment;
      } else {
        // Same end date, lower payment
        const remaining = Math.max(1, totalPeriods(m) - startPeriod);
        newPayment = annuity(left, rateForPeriod(m, startPeriod + 1), this.periodsPerYear, remaining);
        after = runFrom(m, startPeriod, left, newPayment, 0, true);
      }
    } else {
      after = runFrom(m, startPeriod, capital, payment, extra, true);
      newPayment = payment + extra;
      extraPaid = Math.min(extra * after.periods, capital);
    }
    this.afterRun = after;

    const beforeTotal = capital + before.interest;
    this.result = {
      before: { payment, periods: before.periods, interest: before.interest, total: beforeTotal },
      after: {
        payment: newPayment,
        periods: after.periods,
        interest: after.interest,
        total: capital + after.interest,
      },
      interestSaved: before.interest - after.interest,
      periodsSaved: Math.max(0, before.periods - after.periods),
      extraPaid,
      paidOff,
    };
    this.buildChart();
  }

  // ---------------------------------------------------------------------------
  // Chart
  // ---------------------------------------------------------------------------

  private observeChart(): void {
    setTimeout(() => {
      const host = this.chartHost?.nativeElement;
      if (host && this.resizeObserver) this.resizeObserver.observe(host);
    });
  }

  buildChart(): void {
    const before = this.beforeRun;
    const capital = this.capital ?? 0;
    if (!before || !before.rows.length || capital <= 0) {
      this.beforeLine = this.afterLine = null;
      return;
    }
    const start = this.position.startPeriod;
    const w = Math.max(this.chartWidth - this.pad.left - this.pad.right, 50);
    const h = this.chartHeight - this.pad.top - this.pad.bottom;
    const span = Math.max(before.rows.length, 1);
    const ticks = niceTicks(0, capital, 4).filter(t => t >= 0);
    const top = ticks[ticks.length - 1] || capital;
    const x = (i: number) => this.pad.left + (i / span) * w;
    const y = (v: number) => this.pad.top + h - (v / top) * h;

    const line = (run: RunResult | null, startCapital: number): ChartLine | null => {
      if (!run) return null;
      const points = [[x(0), y(startCapital)], ...run.rows.map((r, i) => [x(i + 1), y(r.remainingCapital)])];
      if (!run.rows.length) points.push([x(0), y(0)]); // paid off at once
      const path = points.map(([px, py], i) => `${i ? 'L' : 'M'}${px.toFixed(1)},${py.toFixed(1)}`).join('');
      const last = points[points.length - 1];
      return { path, endX: last[0], endY: last[1] };
    };

    this.beforeLine = line(before, capital);
    const afterStart = this.kind === 'single' ? Math.max(0, capital - Math.min(this.extra ?? 0, capital)) : capital;
    this.afterLine = this.result ? line(this.afterRun, afterStart) : null;
    this.yTicks = ticks.map(value => ({ y: y(value), value }));

    // X axis in years from today
    const ppy = this.periodsPerYear;
    const years = span / ppy;
    const step = years > 20 ? 5 : years > 8 ? 2 : 1;
    this.xTicks = [];
    for (let yr = 0; yr <= years + 1e-9; yr += step) {
      this.xTicks.push({ x: x(yr * ppy), label: yr === 0 ? 'Hoy' : `${yr} a` });
    }
    const review = this.reviewPeriod;
    this.reviewX = review !== null ? x(review - 1 - start) : null;
    this.observeChart();
  }

  formatAxis(value: number): string {
    const v = value * this.currencyService.exchangeRate;
    const symbol = this.currencyService.currentCurrency.symbol;
    if (Math.abs(v) >= 1000) return `${Math.round(v / 1000).toLocaleString('es-ES')} k${symbol}`;
    return `${Math.round(v)} ${symbol}`;
  }

  get currencySymbol(): string {
    return this.currencyService.currentCurrency.symbol;
  }
}
