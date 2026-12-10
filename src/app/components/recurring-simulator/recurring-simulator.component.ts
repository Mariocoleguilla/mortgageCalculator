import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterModule } from '@angular/router';
import { Subscription } from 'rxjs';
import { MortgageService } from 'src/app/services/mortgage.service';
import { CurrencyService } from 'src/app/services/currency.service';
import { CurrencyConvertPipe } from 'src/app/pipes/currency-convert.pipe';
import { BackButtonComponent } from 'src/app/components/back-button/back-button.component';
import { FormMortgage } from 'src/app/models/form-mortgage/form-mortgage.module';
import {
  ScheduleRow, buildSchedule, isVariableRate, paymentAfter, positionForCapital, rateSummary, runFrom,
} from 'src/app/services/mortgage-schedule';

type InputMode = 'installment' | 'manual';

@Component({
  selector: 'app-recurring-simulator',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, CurrencyConvertPipe, BackButtonComponent],
  templateUrl: './recurring-simulator.component.html',
  styleUrls: ['../amortization-simulator.component/amortization-simulator.component.sass', './recurring-simulator.component.sass']
})
export class RecurringSimulatorComponent implements OnInit, OnDestroy {

  // Base mortgage data
  amount: number = 0;
  interestRate: number = 0;
  years: number = 0;
  periodsPerYear: number = 12;
  monthlyFee: number = 0;
  totalPeriods: number = 0;
  totalInterest: number = 0;
  /** "2,5 %" or "2 % → 3,25 %" for variable/mixed mortgages. */
  rateLabel = '';
  isVariable = false;
  private mortgage!: FormMortgage;
  private schedule: ScheduleRow[] = [];

  // Input mode
  mode: InputMode = 'manual';

  // Installment mode (from table click)
  selectedInstallment: any = null;

  // Manual mode
  manualRemainingCapital: number | null = null;
  formattedManualCapital: string = '';

  // Recurring extra payment per period
  monthlyExtraPayment: number = 0;
  formattedMonthlyExtraPayment: string = '';

  // Simulation results
  newMonthlyFee: number | null = null;
  newTotalPeriods: number | null = null;
  periodsReduced: number | null = null;
  interestBefore: number | null = null;
  interestAfter: number | null = null;
  interestSavings: number | null = null;

  private installmentSub!: Subscription;
  private currencySub!: Subscription;

  constructor(
    private mortgageService: MortgageService,
    private currencyService: CurrencyService,
    private router: Router
  ) {}

  ngOnInit(): void {
    const data = this.mortgageService.formData.value;

    if (!data || !data.amount) {
      this.router.navigate(['/home']);
      return;
    }

    this.mortgage = data;
    this.amount = data.amount;
    this.interestRate = data.interestRate;
    this.years = data.years;
    this.periodsPerYear = data.periodsPerYear ?? 12;
    this.computeBaseValues();

    // Subscribe to installment changes to reactively update/clear state
    this.installmentSub = this.mortgageService.selectedInstallment$.subscribe(inst => {
      this.selectedInstallment = inst;
      if (inst) {
        this.mode = 'installment';
      } else {
        this.mode = 'manual';
        this.monthlyExtraPayment = 0;
        this.formattedMonthlyExtraPayment = '';
        this.clearResults();
      }
    });

    // Subscribe to currency updates
    this.currencySub = this.currencyService.exchangeRate$.subscribe(() => {
      this.onInputChange();
    });
  }

  ngOnDestroy(): void {
    this.installmentSub?.unsubscribe();
    this.currencySub?.unsubscribe();
  }

  computeBaseValues(): void {
    this.schedule = buildSchedule(this.mortgage);
    this.totalPeriods = this.schedule.length;
    this.monthlyFee = this.schedule[0]?.monthlyFee ?? 0;
    this.totalInterest = this.schedule.reduce((sum, r) => sum + r.fees, 0);
    this.rateLabel = rateSummary(this.mortgage);
    this.isVariable = isVariableRate(this.mortgage);
  }

  /** Payments already made, outstanding capital and next base payment, from the installment or the typed capital. */
  get position(): { startPeriod: number; capital: number; payment: number } {
    if (this.mode === 'installment' && this.selectedInstallment) {
      const startPeriod = this.selectedInstallment.period;
      return { startPeriod, capital: this.selectedInstallment.remainingCapital, payment: paymentAfter(this.schedule, startPeriod) };
    }
    const capital = this.manualRemainingCapital ?? this.amount;
    return { capital, ...positionForCapital(this.schedule, capital) };
  }

  /** The loan from the current position with no extra payments. */
  private runBefore() {
    const { startPeriod, capital, payment } = this.position;
    return runFrom(this.mortgage, startPeriod, capital, payment);
  }

  get activeCapital(): number {
    return this.position.capital;
  }

  get remainingPeriodsBefore(): number {
    return this.runBefore().periods;
  }

  get currentInterestBefore(): number | null {
    const capital = this.activeCapital;
    if (!capital || capital <= 0) return null;
    return this.runBefore().interest;
  }

  calculateSimulation(): void {
    const { startPeriod, capital, payment } = this.position;
    if (!capital || capital <= 0 || this.monthlyExtraPayment <= 0) {
      this.clearResults();
      return;
    }

    const before = runFrom(this.mortgage, startPeriod, capital, payment);
    // The extra goes to capital every period; the base payment is recalculated at rate reviews
    const after = runFrom(this.mortgage, startPeriod, capital, payment, this.monthlyExtraPayment);

    this.interestBefore = before.interest;
    this.newMonthlyFee = payment + this.monthlyExtraPayment;
    this.newTotalPeriods = after.periods;
    this.periodsReduced = before.periods - after.periods;
    this.interestAfter = after.interest;
    this.interestSavings = this.interestBefore - this.interestAfter;
  }

  clearResults(): void {
    this.newMonthlyFee = null;
    this.newTotalPeriods = null;
    this.periodsReduced = null;
    this.interestBefore = null;
    this.interestAfter = null;
    this.interestSavings = null;
  }

  onModeChange(): void {
    this.monthlyExtraPayment = 0;
    this.clearResults();
  }

  onInputChange(): void {
    if (this.monthlyExtraPayment > 0) {
      this.calculateSimulation();
    } else {
      this.clearResults();
    }
  }

  goToTable(): void {
    this.mortgageService.pendingSimulatorRoute = '/recurring-simulator';
    this.router.navigate(['/table']);
  }

  clearInstallment(): void {
    this.mortgageService.clearSelectedInstallment();
    this.selectedInstallment = null;
    this.mode = 'manual';
    this.monthlyExtraPayment = 0;
    this.formattedMonthlyExtraPayment = '';
    this.clearResults();
  }

  formatAmount(value: number): string {
    return value?.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '';
  }

  // Currency helpers
  get exchangeRate(): number {
    return this.currencyService.exchangeRate;
  }

  get currencySymbol(): string {
    return this.currencyService.currentCurrency.symbol;
  }

  get amountInCurrency(): number {
    return this.amount * this.exchangeRate;
  }

  get manualRemainingCapitalInCurrency(): number | null {
    return this.manualRemainingCapital !== null
      ? this.manualRemainingCapital * this.exchangeRate
      : null;
  }

  onManualCapitalChange(val: number): void {
    this.manualRemainingCapital = val ? val / this.exchangeRate : null;
    this.onInputChange();
  }

  get monthlyExtraPaymentInCurrency(): number {
    return this.monthlyExtraPayment * this.exchangeRate;
  }

  onMonthlyExtraChange(val: number): void {
    this.monthlyExtraPayment = val ? val / this.exchangeRate : 0;
    this.onInputChange();
  }
}
