import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, Router } from '@angular/router';
import { PrepaymentSimulatorComponent } from './prepayment-simulator.component';
import { MortgageService } from 'src/app/services/mortgage.service';
import { buildSchedule } from 'src/app/services/mortgage-schedule';
import {
  clearAppStorage, provideFirebaseFakes, SAMPLE_MORTGAGE, SAMPLE_VARIABLE_MORTGAGE,
} from 'src/testing/test-providers';

describe('PrepaymentSimulatorComponent', () => {
  let component: PrepaymentSimulatorComponent;
  let fixture: ComponentFixture<PrepaymentSimulatorComponent>;
  let mortgageService: MortgageService;
  let router: Router;
  let el: HTMLElement;

  async function setup(options: { data?: any; installment?: any; query?: Record<string, string> } = {}): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [PrepaymentSimulatorComponent],
      providers: [
        provideRouter([]),
        ...provideFirebaseFakes(),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(options.query ?? {}) } } },
      ],
    }).compileComponents();

    mortgageService = TestBed.inject(MortgageService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    if (options.data !== null) mortgageService.setFormData(options.data ?? SAMPLE_MORTGAGE);
    if (options.installment) mortgageService.setSelectedInstallment(options.installment);

    fixture = TestBed.createComponent(PrepaymentSimulatorComponent);
    component = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  function type(selector: string, value: string): void {
    const input = el.querySelector(selector) as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    fixture.detectChanges();
  }

  function click(text: string): void {
    Array.from(el.querySelectorAll<HTMLButtonElement>('.segmented button'))
      .find(b => b.textContent?.trim() === text)!.click();
    fixture.detectChanges();
  }

  beforeEach(() => clearAppStorage());
  afterEach(() => clearAppStorage());

  it('should redirect home without mortgage data', async () => {
    await setup({ data: null });
    expect(router.navigate).toHaveBeenCalledWith(['/home']);
  });

  it('should start from the whole loan and wait for an amount', async () => {
    await setup();
    expect(component.capital).toBe(180000);
    expect(component.source).toBe('start');
    expect((el.querySelector('#sim-capital') as HTMLInputElement).value).toBe('180.000');
    expect(component.result).toBeNull();
    expect(el.querySelector('.empty')).toBeTruthy();
  });

  it('should shorten the term keeping the payment', async () => {
    await setup();
    type('#sim-extra', '20000');

    const r = component.result!;
    expect(r.after.payment).toBeCloseTo(r.before.payment, 6);
    expect(r.before.periods).toBeCloseTo(360, 6);
    expect(r.periodsSaved).toBeGreaterThan(40);
    expect(r.interestSaved).toBeGreaterThan(10000);
    expect(r.extraPaid).toBe(20000);
    expect(el.querySelector('.verdict-detail')?.textContent).toContain('antes');
    expect(el.querySelectorAll('.chart path.line').length).toBe(2);
  });

  it('should lower the payment keeping the term', async () => {
    await setup();
    type('#sim-extra', '20000');
    click('Cuota');

    const r = component.result!;
    expect(r.after.payment).toBeLessThan(r.before.payment);
    expect(r.after.periods).toBeCloseTo(360, 6);
    expect(r.interestSaved).toBeGreaterThan(0);
    // Reducing the term saves more interest
    const paymentSaving = r.interestSaved;
    click('Plazo');
    expect(component.result!.interestSaved).toBeGreaterThan(paymentSaving);
  });

  it('should cancel the loan when the amount covers the debt', async () => {
    await setup();
    type('#sim-extra', '200000');
    expect(component.result!.paidOff).toBeTrue();
    expect(component.result!.extraPaid).toBe(180000);
    expect(component.result!.after.interest).toBe(0);
  });

  it('should open in recurring mode from the old link and add the extra to every payment', async () => {
    await setup({ query: { modo: 'periodico' } });
    expect(component.kind).toBe('recurring');
    type('#sim-extra', '100');

    const r = component.result!;
    expect(r.after.payment).toBeCloseTo(r.before.payment + 100, 6);
    expect(r.periodsSaved).toBeGreaterThan(0);
    expect(el.querySelector('label[for="sim-extra"]')?.textContent).toContain('Extra en cada cuota');
    // No term/payment choice for recurring payments
    expect(Array.from(el.querySelectorAll('.segmented button')).some(b => b.textContent?.trim() === 'Cuota')).toBeFalse();
  });

  it('should start from the selected installment and switch to custom when the capital is edited', async () => {
    const row = buildSchedule({ ...SAMPLE_MORTGAGE, rateType: 'fixed' })[59];
    await setup({ installment: row });
    expect(component.source).toBe('installment');
    expect(component.capital).toBe(row.remainingCapital);
    expect(component.position.startPeriod).toBe(60);
    expect(el.querySelector('.card-hint')?.textContent).toContain('#60');

    type('#sim-capital', '100000');
    expect(component.source).toBe('custom');
    expect(component.capital).toBe(100000);
    expect(component.position.startPeriod).toBeGreaterThan(60);
  });

  it('should explain the rate review of a variable mortgage', async () => {
    await setup({ data: SAMPLE_VARIABLE_MORTGAGE });
    type('#sim-extra', '20000');
    expect(component.reviewPeriod).toBe(13);
    expect(el.querySelector('.note')?.textContent).toContain('cuota 13');
    expect(el.querySelector('.chart line.review')).toBeTruthy();
  });
});
