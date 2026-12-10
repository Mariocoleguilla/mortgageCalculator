import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { AmountInputDirective } from './amount-input.directive';
import { CurrencyService } from 'src/app/services/currency.service';

@Component({
  standalone: true,
  imports: [FormsModule, AmountInputDirective],
  template: `<input appAmount [(ngModel)]="value" />`,
})
class HostComponent {
  value: number | null = 180000;
}

describe('AmountInputDirective', () => {
  let rate = 1;
  const currency = {
    get exchangeRate() { return rate; },
    exchangeRate$: { subscribe: (fn: () => void) => { render = fn; return { unsubscribe() {} }; } },
    convertToBase: (v: number) => v / rate,
  };
  let render: () => void = () => {};

  async function setup() {
    rate = 1;
    await TestBed.configureTestingModule({
      imports: [HostComponent],
      providers: [{ provide: CurrencyService, useValue: currency }],
    }).compileComponents();
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, input: fixture.nativeElement.querySelector('input') as HTMLInputElement };
  }

  it('should show the model with thousand separators', async () => {
    const { input } = await setup();
    expect(input.value).toBe('180.000');
    expect(input.getAttribute('inputmode')).toBe('numeric');
  });

  it('should parse what the user types and re-format it', async () => {
    const { fixture, input } = await setup();
    input.value = '1500x00';
    input.setSelectionRange(7, 7);
    input.dispatchEvent(new Event('input'));
    expect(input.value).toBe('150.000');
    expect(input.selectionStart).toBe(7);
    expect(fixture.componentInstance.value).toBe(150000);

    input.value = '';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.value).toBeNull();
  });

  it('should show and read amounts in the active currency, keeping the model in EUR', async () => {
    const { fixture, input } = await setup();
    rate = 2;
    render();
    expect(input.value).toBe('360.000');

    input.value = '100.000';
    input.dispatchEvent(new Event('input'));
    expect(fixture.componentInstance.value).toBe(50000);
  });
});
