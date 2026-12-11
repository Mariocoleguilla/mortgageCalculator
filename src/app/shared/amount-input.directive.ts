import { Directive, ElementRef, forwardRef, HostListener, OnDestroy } from '@angular/core';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { Subscription } from 'rxjs';
import { CurrencyService } from 'src/app/services/currency.service';

/**
 * Money input: `<input appAmount [(ngModel)]="eur">` or `formControlName`.
 *
 * The model holds the amount in the app's base currency (EUR); the field shows it in the
 * active currency as a whole number with thousand separators ("180.000"), keeps the caret
 * next to the same digit while typing, and re-renders when the currency changes.
 */
@Directive({
  selector: 'input[appAmount]',
  standalone: true,
  host: { type: 'text', inputmode: 'numeric', autocomplete: 'off' },
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => AmountInputDirective), multi: true }],
})
export class AmountInputDirective implements ControlValueAccessor, OnDestroy {
  private value: number | null = null;
  private onChange: (value: number | null) => void = () => {};
  private onTouched: () => void = () => {};
  private readonly currencySub: Subscription;

  constructor(
    private readonly el: ElementRef<HTMLInputElement>,
    private readonly currency: CurrencyService,
  ) {
    this.currencySub = currency.exchangeRate$.subscribe(() => this.render());
  }

  writeValue(value: number | null | undefined): void {
    this.value = value ?? null;
    this.render();
  }

  registerOnChange(fn: (value: number | null) => void): void {
    this.onChange = fn;
  }

  registerOnTouched(fn: () => void): void {
    this.onTouched = fn;
  }

  setDisabledState(disabled: boolean): void {
    this.el.nativeElement.disabled = disabled;
  }

  @HostListener('input')
  onInput(): void {
    const input = this.el.nativeElement;
    const raw = input.value;
    const digitsBeforeCaret = raw.slice(0, input.selectionStart ?? raw.length).replace(/\D/g, '').length;
    const digits = raw.replace(/\D/g, '');
    const typed = digits ? parseInt(digits, 10) : null;

    const formatted = format(typed);
    input.value = formatted;
    let caret = 0;
    for (let seen = 0; caret < formatted.length && seen < digitsBeforeCaret; caret++) {
      if (/\d/.test(formatted[caret])) seen++;
    }
    input.setSelectionRange(caret, caret);

    this.value = typed === null ? null : this.currency.convertToBase(typed);
    this.onChange(this.value);
  }

  @HostListener('blur')
  onBlur(): void {
    this.onTouched();
  }

  ngOnDestroy(): void {
    this.currencySub.unsubscribe();
  }

  private render(): void {
    this.el.nativeElement.value = format(this.value === null ? null : Math.round(this.value * this.currency.exchangeRate));
  }
}

function format(value: number | null): string {
  return value === null ? '' : value.toLocaleString('de-DE');
}
