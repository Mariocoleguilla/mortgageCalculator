import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { formatMonths, niceTicks, PrepayVsSaveComponent } from './prepay-vs-save.component';
import { MortgageService } from 'src/app/services/mortgage.service';
import { clearAppStorage, provideFirebaseFakes, SAMPLE_MORTGAGE, SAMPLE_VARIABLE_MORTGAGE } from 'src/testing/test-providers';

describe('PrepayVsSaveComponent', () => {
  let component: PrepayVsSaveComponent;
  let fixture: ComponentFixture<PrepayVsSaveComponent>;
  let mortgageService: MortgageService;
  let el: HTMLElement;

  async function setup(options: { mortgage?: boolean; data?: any; installment?: any } = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [PrepayVsSaveComponent],
      providers: [provideRouter([]), ...provideFirebaseFakes()],
    }).compileComponents();

    mortgageService = TestBed.inject(MortgageService);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    if (options.mortgage !== false) mortgageService.setFormData(options.data ?? SAMPLE_MORTGAGE);
    if (options.installment) mortgageService.setSelectedInstallment(options.installment);

    fixture = TestBed.createComponent(PrepayVsSaveComponent);
    component = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable(); // ngModel writes the inputs asynchronously
    fixture.detectChanges();
  }

  function type(selector: string, value: string): void {
    const input = el.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  beforeEach(() => clearAppStorage());
  afterEach(() => clearAppStorage());

  it('should redirect home without mortgage data', async () => {
    await setup({ mortgage: false });
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/home']);
  });

  it('should prefill from the start of the mortgage', async () => {
    await setup();
    expect(component.form.remainingCapital).toBe(180000);
    expect(component.form.remainingMonths).toBe(360);
    expect(component.form.mortgageRate).toBe(2.5);
    expect(component.source).toBe('start');
    expect((el.querySelector('#pvs-capital') as HTMLInputElement).value).toBe('180.000');
  });

  it('should prefill from the installment selected in the table', async () => {
    await setup({ installment: { period: 60, remainingCapital: 153256.42 } });
    expect(component.form.remainingCapital).toBe(153256.42);
    expect(component.form.remainingMonths).toBe(300);
    expect(component.source).toBe('installment');
    expect(el.querySelector('.card-hint')?.textContent).toContain('#60');
  });

  describe('variable mortgage', () => {
    it('should include the coming rate review while in the initial period', async () => {
      await setup({ data: SAMPLE_VARIABLE_MORTGAGE, installment: { period: 4, remainingCapital: 178000 } });
      expect(component.hasRateChange).toBeTrue();
      expect(component.form.mortgageRate).toBe(2);
      expect(component.form.mortgageRateAfter).toBe(2.95);
      expect(component.form.rateChangeMonth).toBe(8);
      expect(el.querySelector('#pvs-rate-after')).toBeTruthy();
      expect(el.querySelector('label[for="pvs-mortgage-rate"]')?.textContent).toContain('TIN actual');
      expect(component.result).not.toBeNull();
    });

    it('should use the variable rate once the review has happened', async () => {
      await setup({ data: SAMPLE_VARIABLE_MORTGAGE, installment: { period: 24, remainingCapital: 170000 } });
      expect(component.hasRateChange).toBeFalse();
      expect(component.form.mortgageRate).toBe(2.95);
      expect(el.querySelector('#pvs-rate-after')).toBeNull();
    });
  });

  it('should show a verdict, the break-even rate and the chart', async () => {
    await setup();
    expect(component.result).not.toBeNull();
    expect(el.querySelector('.verdict h3')?.textContent).toContain('amortizar');
    expect(el.querySelector('.break-even')?.textContent).toContain('3,09');
    expect(el.querySelectorAll('.bar').length).toBe(30);
  });

  it('should recommend the account when it pays more than the mortgage costs', async () => {
    await setup();
    type('#pvs-savings-rate', '5');
    // ngModel updates asynchronously
    await fixture.whenStable();
    fixture.detectChanges();

    expect(component.result?.winner).toBe('save');
    expect(el.querySelector('.verdict')?.classList).toContain('save');
    expect(el.querySelector('.verdict h3')?.textContent).toContain('cuenta remunerada');
    expect(el.querySelectorAll('.bar.neg').length).toBeGreaterThan(0);
  });

  it('should parse formatted amounts and mark the data as custom', async () => {
    await setup();
    type('#pvs-amount', '25000');
    expect((el.querySelector('#pvs-amount') as HTMLInputElement).value).toBe('25.000');
    expect(component.form.amount).toBe(25000);

    type('#pvs-capital', '120000');
    expect(component.form.remainingCapital).toBe(120000);
    expect(component.source).toBe('custom');
  });

  it('should switch the strategy and show the new payment', async () => {
    await setup();
    const paymentBtn = Array.from(el.querySelectorAll<HTMLButtonElement>('.segmented button'))
      .find(b => b.textContent?.includes('Cuota'))!;
    paymentBtn.click();
    fixture.detectChanges();

    expect(component.form.strategy).toBe('payment');
    expect(el.querySelector('.option')?.textContent).toContain('Nueva cuota');
  });

  it('should hide the results while the form is incomplete', async () => {
    await setup();
    type('#pvs-amount', '');
    expect(component.result).toBeNull();
    expect(el.querySelector('.verdict')).toBeNull();
    expect(el.querySelector('.empty')).toBeTruthy();
  });

  it('should follow the installment when it changes after opening the page', async () => {
    await setup();
    expect(component.source).toBe('start');

    mortgageService.setSelectedInstallment({ period: 120, remainingCapital: 120000 });
    fixture.detectChanges();

    expect(component.form.remainingCapital).toBe(120000);
    expect(component.form.remainingMonths).toBe(240);
    expect(component.source).toBe('installment');
    expect(el.querySelector('.card-hint')?.textContent).toContain('#120');

    mortgageService.clearSelectedInstallment();
    fixture.detectChanges();
    expect(component.form.remainingCapital).toBe(180000);
    expect(component.source).toBe('start');
  });

  it('should use the selected installment even when the session has older values', async () => {
    // A previous visit saved custom capital/term; the installment must win
    sessionStorage.setItem('mortgagePrepayVsSave', JSON.stringify({ remainingCapital: 99999, remainingMonths: 12, mortgageRate: 9, amount: 5000 }));
    await setup({ installment: { period: 60, remainingCapital: 153256.42 } });

    expect(component.form.remainingCapital).toBe(153256.42);
    expect(component.form.remainingMonths).toBe(300);
    expect(component.form.mortgageRate).toBe(2.5);
    expect(component.form.amount).toBe(5000); // the user's own input is kept
  });

  it('should open the table and come back here after picking a row', async () => {
    await setup();
    component.goToTable();
    expect(mortgageService.pendingSimulatorRoute).toBe('/prepay-vs-save');
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/table']);
  });

  it('should remember the inputs during the session', async () => {
    await setup();
    type('#pvs-amount', '30000');
    const saved = JSON.parse(sessionStorage.getItem('mortgagePrepayVsSave')!);
    expect(saved.amount).toBe(30000);
    // Today's situation is never stored here: it comes from the selected installment
    expect(saved.remainingCapital).toBeUndefined();
    expect(saved.remainingMonths).toBeUndefined();
  });

  describe('helpers', () => {
    it('formatMonths should read naturally in Spanish', () => {
      expect(formatMonths(300)).toBe('25 años');
      expect(formatMonths(26)).toBe('2 años y 2 meses');
      expect(formatMonths(13)).toBe('1 año y 1 mes');
      expect(formatMonths(5)).toBe('5 meses');
      expect(formatMonths(0)).toBe('0 meses');
    });

    it('niceTicks should include zero and cover the range with round steps', () => {
      expect(niceTicks(0, 3507)).toEqual([0, 1000, 2000, 3000, 4000]);
      const mixed = niceTicks(-1500, 5400);
      expect(mixed).toContain(0);
      expect(mixed[0]).toBeLessThanOrEqual(-1500);
      expect(mixed[mixed.length - 1]).toBeGreaterThanOrEqual(5400);
    });
  });
});
