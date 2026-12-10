import { Component, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormGroup, FormBuilder, ValidationErrors, Validators, ReactiveFormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { MortgageService } from 'src/app/services/mortgage.service';
import { CurrencyService } from 'src/app/services/currency.service';
import { AuthService } from 'src/app/services/auth.service';
import { Subscription } from 'rxjs';
import { CurrencyConvertPipe } from 'src/app/pipes/currency-convert.pipe';
import { FormMortgage, RateType } from 'src/app/models/form-mortgage/form-mortgage.module';
import { buildSchedule, fixedPeriods, rateTypeOf, totalPeriods, variableRate } from 'src/app/services/mortgage-schedule';

/** Live summary shown under the form. Amounts in base currency (EUR). */
export interface MortgagePreview {
  payment: number;
  totalInterest: number;
  total: number;
  /** Set when the rate changes during the term (variable/mixed). */
  change: {
    /** First payment at the new rate, and the year (1-based) it falls in. */
    fromPeriod: number;
    year: number;
    rate: number;
    payment: number;
    /** Payment after the change if Euribor were 1 point higher. */
    paymentIfEuriborUp: number;
  } | null;
}

/** Fixed years must leave part of the term at the variable rate. */
function fixedYearsWithinTerm(group: AbstractControl): ValidationErrors | null {
  const { rateType, fixedYears, years } = group.value;
  if (rateType === 'fixed' || fixedYears === null || fixedYears === undefined || !years) return null;
  return fixedYears >= years ? { fixedYearsTooLong: true } : null;
}

@Component({
    selector: 'app-form-mortgage',
    standalone: true,
    imports: [CommonModule, ReactiveFormsModule, CurrencyConvertPipe],
    templateUrl: './form-mortgage.component.html',
    styleUrls: ['./form-mortgage.component.sass']
})
export class FormMortgageComponent implements OnInit, OnDestroy {

  mortgageForm: FormGroup;
  formattedAmount: string = '';
  showWarning = false;
  user: any = null;
  private warningSubscription!: Subscription;
  private currencySub!: Subscription;
  private authSub!: Subscription;
  private hasMortgageDataSub!: Subscription;
  private previousRate = 1;

  readonly rateTypeOptions: { value: RateType; label: string }[] = [
    { value: 'fixed', label: 'Fija' },
    { value: 'variable', label: 'Variable' },
    { value: 'mixed', label: 'Mixta' },
  ];

  private previewCache: { key: string; value: MortgagePreview | null } | null = null;
  private rateTypeSub?: Subscription;

  readonly periodOptions = [
    { value: 12, label: 'Mensual' },
    { value: 4, label: 'Trimestral' },
    { value: 2, label: 'Semestral' },
    { value: 1, label: 'Anual' },
  ];

  constructor(
    private fb: FormBuilder,
    private router: Router,
    private mortgageService: MortgageService,
    private currencyService: CurrencyService,
    private authService: AuthService
  ) {
    this.mortgageForm = this.fb.group({
      amount: [null, [Validators.required, Validators.min(1000)]],
      interestRate: [null, [Validators.required, Validators.min(0), Validators.max(100)]],
      years: [null, [Validators.required, Validators.min(1)]],
      periodsPerYear: [12, [Validators.required, Validators.min(1)]],
      rateType: ['fixed' as RateType],
      fixedYears: [null as number | null],
      spread: [null as number | null],
      euribor: [null as number | null],
    }, { validators: fixedYearsWithinTerm });
  }

  get rateType(): RateType {
    return this.mortgageForm.get('rateType')?.value ?? 'fixed';
  }

  /** A variable mortgage with no initial period starts straight at Euribor + spread. */
  get needsInitialRate(): boolean {
    return !(this.rateType === 'variable' && this.mortgageForm.get('fixedYears')?.value === 0);
  }

  setRateType(type: RateType): void {
    const fixedYears = this.mortgageForm.get('fixedYears')?.value;
    const patch: any = { rateType: type };
    // Typical defaults: variable mortgages usually have 6–12 months at a fixed rate, mixed ones 5–15 years
    if (type === 'variable' && (fixedYears === null || fixedYears > 2)) patch.fixedYears = 1;
    if (type === 'mixed' && (fixedYears === null || fixedYears < 1)) patch.fixedYears = 10;
    this.mortgageForm.patchValue(patch);
  }

  /** Validators of the variable-rate fields depend on the mortgage type. */
  private applyRateValidators(): void {
    const type = this.rateType;
    const variable = type !== 'fixed';
    const set = (name: string, validators: any[]) => {
      const control = this.mortgageForm.get(name)!;
      control.setValidators(validators);
      control.updateValueAndValidity({ emitEvent: false });
    };
    set('fixedYears', variable ? [Validators.required, Validators.min(type === 'mixed' ? 1 : 0)] : []);
    set('spread', variable ? [Validators.required, Validators.min(0), Validators.max(10)] : []);
    set('euribor', variable ? [Validators.required, Validators.min(-1), Validators.max(15)] : []);
    set('interestRate', this.needsInitialRate
      ? [Validators.required, Validators.min(0), Validators.max(100)]
      : []);
    this.mortgageForm.updateValueAndValidity({ emitEvent: false });
  }

  ngOnInit(): void {
    // Show warning if redirected from a protected route
    this.warningSubscription = this.mortgageService.needsMortgageDataWarning$.subscribe(show => {
      if (show) {
        this.showWarning = true;
        this.mortgageService.setNeedsMortgageDataWarning(false);
      }
    });

    this.authSub = this.authService.user$.subscribe(u => {
      this.user = u;
      // When a logged-in user already has mortgage data (loaded from local cache
      // or just synced from Firestore), skip this page and go straight to features.
      if (u && this.mortgageService.hasMortgageData) {
        this.router.navigate(['/features']);
        return;
      }
    });

    // Also react when Firestore finishes loading the data asynchronously
    // (the user object may already be set but data arrives moments later)
    this.hasMortgageDataSub = this.mortgageService.hasMortgageData$.subscribe(hasMortgage => {
      if (hasMortgage && this.authService.currentUser) {
        this.router.navigate(['/features']);
        return;
      }
    });

    // Load existing data from session if available
    const existing = this.mortgageService.formData.value;
    const rate = this.currencyService.exchangeRate;
    if (existing && existing.amount) {
      const amountInCurrency = Math.round(existing.amount * rate);
      this.mortgageForm.patchValue({
        amount: amountInCurrency,
        interestRate: existing.interestRate,
        years: existing.years,
        periodsPerYear: existing.periodsPerYear ?? 12,
        rateType: rateTypeOf(existing),
        fixedYears: existing.fixedYears ?? null,
        spread: existing.spread ?? null,
        euribor: existing.euribor ?? null,
      });
      this.formattedAmount = this.formatNumber(amountInCurrency);
    }

    this.previousRate = rate;

    this.applyRateValidators();
    this.rateTypeSub = this.mortgageForm.valueChanges.subscribe(() => this.applyRateValidators());

    // Listen to currency changes to convert the typed amount in real-time
    this.currencySub = this.currencyService.exchangeRate$.subscribe(newRate => {
      if (newRate === this.previousRate) return;

      const currentAmount = this.mortgageForm.get('amount')?.value;
      if (currentAmount) {
        const newAmount = Math.round((currentAmount / this.previousRate) * newRate);
        this.mortgageForm.patchValue({ amount: newAmount }, { emitEvent: false });
        this.formattedAmount = this.formatNumber(newAmount);
      }
      this.previousRate = newRate;
    });
  }

  formatNumber(value: number | string): string {
    if (value === null || value === undefined || value === '') return '';
    const cleanValue = value.toString().replace(/\D/g, '');
    if (!cleanValue) return '';
    return Number(cleanValue).toLocaleString('de-DE');
  }

  onAmountInput(event: any): void {
    const inputElement = event.target;
    const originalValue = inputElement.value;
    const selectionStart = inputElement.selectionStart;

    const cleanVal = originalValue.replace(/\D/g, '');
    const numericValue = cleanVal ? parseInt(cleanVal, 10) : null;

    this.mortgageForm.patchValue({ amount: numericValue }, { emitEvent: false });
    this.mortgageForm.get('amount')?.markAsTouched();

    const formatted = this.formatNumber(cleanVal);
    this.formattedAmount = formatted;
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
  }

  onAmountBlur(): void {
    this.mortgageForm.get('amount')?.markAsTouched();
  }

  submitForm(): void {
    const formData = this.toMortgage(this.mortgageForm.value);
    if (!formData) return;
    this.mortgageService.setFormData(formData);
    this.router.navigate(['/features']);
  }

  ngOnDestroy(): void {
    this.warningSubscription?.unsubscribe();
    this.currencySub?.unsubscribe();
    this.authSub?.unsubscribe();
    this.hasMortgageDataSub?.unsubscribe();
    this.rateTypeSub?.unsubscribe();
  }

  async login(): Promise<void> {
    try {
      await this.authService.loginWithGoogle();
      // On success, redirect to features if we have mortgage data loaded
      if (this.mortgageService.hasMortgageData) {
        this.router.navigate(['/features']);
      }
    } catch (err) {
      console.error('Login error from mortgage form:', err);
    }
  }

  /**
   * Mortgage as stored by the app (amount in base currency), or null while incomplete.
   * Variable-rate fields are only kept for variable/mixed mortgages.
   */
  private toMortgage(v: any): FormMortgage | null {
    const type: RateType = v.rateType ?? 'fixed';
    if (!v.amount || v.amount < 1000 || !v.years || v.years < 1 || !v.periodsPerYear) return null;
    const base = {
      amount: this.currencyService.convertToBase(v.amount),
      years: v.years,
      periodsPerYear: v.periodsPerYear,
    };
    if (type === 'fixed') {
      if (v.interestRate === null || v.interestRate < 0) return null;
      return { ...base, interestRate: v.interestRate, rateType: 'fixed' };
    }
    if (v.fixedYears === null || v.fixedYears < 0 || v.fixedYears >= v.years
      || v.spread === null || v.spread === undefined || v.euribor === null || v.euribor === undefined) return null;
    const mortgage: FormMortgage = {
      ...base, rateType: type, interestRate: v.interestRate,
      fixedYears: v.fixedYears, spread: v.spread, euribor: v.euribor,
    };
    // No initial period: the whole loan runs at Euribor + spread
    if (type === 'variable' && v.fixedYears === 0) mortgage.interestRate = variableRate(mortgage);
    if (mortgage.interestRate === null || mortgage.interestRate === undefined || mortgage.interestRate < 0) return null;
    return mortgage;
  }

  /** Live payment summary, or null while the form is incomplete. */
  get preview(): MortgagePreview | null {
    const key = JSON.stringify(this.mortgageForm.value) + this.currencyService.exchangeRate;
    if (this.previewCache?.key !== key) {
      this.previewCache = { key, value: this.computePreview() };
    }
    return this.previewCache.value;
  }

  private computePreview(): MortgagePreview | null {
    const mortgage = this.toMortgage(this.mortgageForm.value);
    if (!mortgage) return null;
    const schedule = buildSchedule(mortgage);
    if (!schedule.length) return null;
    const totalInterest = schedule.reduce((sum, r) => sum + r.fees, 0);
    const preview: MortgagePreview = {
      payment: schedule[0].monthlyFee,
      totalInterest,
      total: mortgage.amount + totalInterest,
      change: null,
    };

    const fixed = fixedPeriods(mortgage);
    if (fixed > 0 && fixed < totalPeriods(mortgage)) {
      const after = schedule[fixed];
      const stressed = buildSchedule({ ...mortgage, euribor: (mortgage.euribor ?? 0) + 1 });
      preview.change = {
        fromPeriod: fixed + 1,
        year: Math.floor(fixed / mortgage.periodsPerYear) + 1,
        rate: after.rate,
        payment: after.monthlyFee,
        paymentIfEuriborUp: stressed[fixed]?.monthlyFee ?? after.monthlyFee,
      };
    }
    return preview;
  }

  /** Payment per period in base currency (EUR), or null while the form is incomplete. */
  get previewPayment(): number | null {
    return this.preview?.payment ?? null;
  }

  get previewTotal(): number | null {
    return this.preview?.total ?? null;
  }

  get previewInterest(): number | null {
    return this.preview?.totalInterest ?? null;
  }

  get currencySymbol(): string {
    return this.currencyService.currentCurrency.symbol;
  }

  get currencyCode(): string {
    return this.currencyService.currentCurrency.code;
  }
}
