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
  selector: 'app-amortization-simulator',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterModule, CurrencyConvertPipe, BackButtonComponent],
  templateUrl: './amortization-simulator.component.html',
  styleUrls: ['./amortization-simulator.component.sass']
})
export class AmortizationSimulatorComponent implements OnInit, OnDestroy {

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

  // Extra payment (shared by both modes)
  extraPayment: number = 0;
  formattedExtraPayment: string = '';

  // Computed simulation results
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
        this.extraPayment = 0;
        this.formattedExtraPayment = '';
        this.clearResults();
      }
    });

    // Subscribe to currency changes
    this.currencySub = this.currencyService.exchangeRate$.subscribe(() => {
      const rate = this.currencyService.exchangeRate;
      if (this.manualRemainingCapital) {
        this.formattedManualCapital = this.formatNumber(Math.round(this.manualRemainingCapital * rate));
      }
      if (this.extraPayment) {
        this.formattedExtraPayment = this.formatNumber(Math.round(this.extraPayment * rate));
      }
      this.runSimulation();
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
    if (!capital || capital <= 0) { this.clearResults(); return; }

    // Reduce term: the payment stays the same (until the next rate review), the loan ends earlier
    const before = runFrom(this.mortgage, startPeriod, capital, payment);
    this.interestBefore = before.interest;

    const remainingAfterExtra = capital - this.extraPayment;
    if (remainingAfterExtra <= 0) {
      this.periodsReduced = before.periods;
      this.interestAfter = 0;
      this.interestSavings = this.interestBefore;
      return;
    }

    const after = runFrom(this.mortgage, startPeriod, remainingAfterExtra, payment);
    this.interestAfter = after.interest;
    this.periodsReduced = before.periods - after.periods;
    this.interestSavings = this.interestBefore - this.interestAfter;
  }

  clearResults(): void {
    this.periodsReduced = null;
    this.interestBefore = null;
    this.interestAfter = null;
    this.interestSavings = null;
  }

  onModeChange(): void {
    this.extraPayment = 0;
    this.formattedExtraPayment = '';
    this.manualRemainingCapital = null;
    this.formattedManualCapital = '';
    this.clearResults();
  }

  formatNumber(value: number | string): string {
    if (value === null || value === undefined || value === '') return '';
    const cleanValue = value.toString().replace(/\D/g, '');
    if (!cleanValue) return '';
    return Number(cleanValue).toLocaleString('de-DE');
  }

  handleNumericInput(event: any, callback: (numericValue: number) => void): string {
    const inputElement = event.target;
    const originalValue = inputElement.value;
    const selectionStart = inputElement.selectionStart;

    const cleanVal = originalValue.replace(/\D/g, '');
    const numericValue = cleanVal ? parseInt(cleanVal, 10) : 0;

    callback(numericValue);

    const formatted = this.formatNumber(cleanVal);
    inputElement.value = formatted;

    let digitsBeforeCursor = 0;
    for (let i = 0; i < selectionStart; i++) {
      if (/\d/.test(originalValue[i])) {
        digitsBeforeCursor++;
      }
    }

    let newCursorPosition = 0;
    let digitsCount = 0;
    while (digitsCount < digitsBeforeCursor && newCursorPosition < formatted.length) {
      if (/\d/.test(formatted[newCursorPosition])) {
        digitsCount++;
      }
      newCursorPosition++;
    }

    inputElement.setSelectionRange(newCursorPosition, newCursorPosition);
    return formatted;
  }

  onManualCapitalInput(event: any): void {
    this.formattedManualCapital = this.handleNumericInput(event, (val) => {
      this.manualRemainingCapital = val ? val / this.currencyService.exchangeRate : null;
    });
    this.runSimulation();
  }

  onExtraPaymentInput(event: any): void {
    this.formattedExtraPayment = this.handleNumericInput(event, (val) => {
      this.extraPayment = val ? val / this.currencyService.exchangeRate : 0;
    });
    this.runSimulation();
  }

  runSimulation(): void {
    if (this.extraPayment > 0) {
      this.calculateSimulation();
    } else {
      this.clearResults();
    }
  }

  formatAmount(value: number): string {
    return value?.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) ?? '';
  }

  goToTable(): void {
    this.mortgageService.pendingSimulatorRoute = '/simulator';
    this.router.navigate(['/table']);
  }

  clearInstallment(): void {
    this.mortgageService.clearSelectedInstallment();
    this.selectedInstallment = null;
    this.mode = 'manual';
    this.extraPayment = 0;
    this.formattedExtraPayment = '';
    this.clearResults();
  }

  get currencySymbol(): string {
    return this.currencyService.currentCurrency.symbol;
  }
}