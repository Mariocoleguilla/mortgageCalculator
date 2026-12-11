import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { FormMortgageComponent } from './form-mortgage.component';
import { MortgageService } from 'src/app/services/mortgage.service';
import { AuthService } from 'src/app/services/auth.service';
import { clearAppStorage, FakeAuthService, provideFirebaseFakes, SAMPLE_MORTGAGE, SAMPLE_VARIABLE_MORTGAGE } from 'src/testing/test-providers';

describe('FormMortgageComponent', () => {
  let component: FormMortgageComponent;
  let fixture: ComponentFixture<FormMortgageComponent>;
  let mortgageService: MortgageService;
  let el: HTMLElement;

  async function setup(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [FormMortgageComponent],
      providers: [provideRouter([]), ...provideFirebaseFakes()],
    }).compileComponents();

    mortgageService = TestBed.inject(MortgageService);
    fixture = TestBed.createComponent(FormMortgageComponent);
    component = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
  }

  function typeAmount(value: string): void {
    const input = el.querySelector('#amount') as HTMLInputElement;
    input.value = value;
    input.setSelectionRange(value.length, value.length);
    input.dispatchEvent(new Event('input'));
    input.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
  }

  let router: Router;
  let mortgageService_setBefore: any = null;

  /** Creates the form as if the user navigated to it from another page (or as the app's first page). */
  async function setupAfterNavigation(user: any = null, landing = false): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [FormMortgageComponent],
      providers: [provideRouter([]), ...provideFirebaseFakes()],
    }).compileComponents();
    mortgageService = TestBed.inject(MortgageService);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    router.navigated = !landing;
    if (user) (TestBed.inject(AuthService) as unknown as FakeAuthService).setUser(user);
    if (mortgageService_setBefore) mortgageService.setFormData(mortgageService_setBefore);
    fixture = TestBed.createComponent(FormMortgageComponent);
    component = fixture.componentInstance;
    el = fixture.nativeElement;
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  beforeEach(() => { clearAppStorage(); mortgageService_setBefore = null; });
  afterEach(() => clearAppStorage());

  it('should create with an invalid, empty form', async () => {
    await setup();
    expect(component).toBeTruthy();
    expect(component.mortgageForm.invalid).toBeTrue();
    expect((el.querySelector('#submit-mortgage-form') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('should format the amount with thousand separators as the user types', async () => {
    await setup();
    typeAmount('180000');
    expect((el.querySelector('#amount') as HTMLInputElement).value).toBe('180.000');
    expect(component.mortgageForm.value.amount).toBe(180000);
  });

  it('should reject amounts under 1.000', async () => {
    await setup();
    typeAmount('500');
    expect(component.mortgageForm.get('amount')?.hasError('min')).toBeTrue();
    expect(el.querySelector('.field-error')?.textContent).toContain('1.000');
  });

  it('should show a live payment preview once the form is complete', async () => {
    await setup();
    expect(component.previewPayment).toBeNull();
    expect(el.querySelector('.payment-preview')).toBeNull();

    component.mortgageForm.patchValue(SAMPLE_MORTGAGE);
    fixture.detectChanges();

    expect(component.previewPayment).toBeCloseTo(711.22, 2);
    expect(component.previewInterest).toBeCloseTo(76038.34, 0);
    expect(el.querySelector('.payment-preview')?.textContent).toContain('711,22');
  });

  it('should select the payment frequency from the segmented control', async () => {
    await setup();
    const quarterly = Array.from(el.querySelectorAll<HTMLButtonElement>('.segmented-control button'))
      .find(b => b.textContent?.includes('Trimestral'))!;

    quarterly.click();
    fixture.detectChanges();

    expect(component.mortgageForm.value.periodsPerYear).toBe(4);
    expect(quarterly.classList).toContain('active');
  });

  it('should save the mortgage and navigate to the features page on submit', async () => {
    await setup();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    component.mortgageForm.patchValue(SAMPLE_MORTGAGE);
    fixture.detectChanges();

    (el.querySelector('#submit-mortgage-form') as HTMLButtonElement).click();

    expect(mortgageService.formData.value).toEqual({ ...SAMPLE_MORTGAGE, rateType: 'fixed' });
    expect(navigate).toHaveBeenCalledWith(['/features']);
  });

  it('should prefill the form with previously saved data', async () => {
    sessionStorage.setItem('mortgageFormData', JSON.stringify(SAMPLE_MORTGAGE));
    await setup();
    expect(component.mortgageForm.value).toEqual({
      ...SAMPLE_MORTGAGE, rateType: 'fixed', fixedYears: null, spread: null, euribor: null,
    });
    await fixture.whenStable();
    expect((el.querySelector('#amount') as HTMLInputElement).value).toBe('180.000');
  });

  describe('variable and mixed mortgages', () => {
    function pick(label: string): void {
      Array.from(el.querySelectorAll<HTMLButtonElement>('.segmented-control.three button'))
        .find(b => b.textContent?.includes(label))!.click();
      fixture.detectChanges();
    }

    it('should hide the variable-rate fields for a fixed mortgage', async () => {
      await setup();
      expect(el.querySelector('.variable-box')).toBeNull();
      expect(el.querySelector('label[for="interestRate"]')?.textContent).toContain('Tipo de interés');
    });

    it('should ask for the initial period, spread and Euribor of a variable mortgage', async () => {
      await setup();
      component.mortgageForm.patchValue(SAMPLE_MORTGAGE);
      pick('Variable');

      expect(component.rateType).toBe('variable');
      expect(component.mortgageForm.value.fixedYears).toBe(1);
      expect(el.querySelector('.variable-box')).toBeTruthy();
      expect(el.querySelector('label[for="interestRate"]')?.textContent).toContain('TIN inicial');
      // Spread and Euribor are still missing
      expect(component.mortgageForm.valid).toBeFalse();
      expect(component.previewPayment).toBeNull();

      component.mortgageForm.patchValue({ interestRate: 2, spread: 0.75, euribor: 2.2 });
      fixture.detectChanges();
      expect(component.mortgageForm.valid).toBeTrue();
      expect(component.preview?.change?.fromPeriod).toBe(13);
      expect(component.preview?.change?.rate).toBe(2.95);
      expect(component.preview!.change!.paymentIfEuriborUp).toBeGreaterThan(component.preview!.change!.payment);
      expect(el.querySelector('.preview-change')?.textContent).toContain('Desde la cuota 13');
      expect(el.querySelector('.preview-risk')?.textContent).toContain('Euríbor sube 1 punto');
    });

    it('should not ask for an initial rate when the loan starts at Euribor + spread', async () => {
      await setup();
      pick('Variable');
      component.mortgageForm.patchValue({ amount: 180000, years: 30, fixedYears: 0, spread: 0.75, euribor: 2.2 });
      fixture.detectChanges();

      expect(el.querySelector('#interestRate')).toBeNull();
      expect(component.mortgageForm.valid).toBeTrue();
      component.submitForm();
      expect(mortgageService.formData.value?.interestRate).toBe(2.95);
    });

    it('should default mixed mortgages to 10 fixed years and reject fixed periods as long as the term', async () => {
      await setup();
      component.mortgageForm.patchValue({ ...SAMPLE_MORTGAGE, spread: 0.75, euribor: 2.2 });
      pick('Mixta');
      expect(component.mortgageForm.value.fixedYears).toBe(10);
      expect(component.mortgageForm.valid).toBeTrue();

      component.mortgageForm.patchValue({ fixedYears: 30 });
      expect(component.mortgageForm.errors?.['fixedYearsTooLong']).toBeTrue();
      expect(component.mortgageForm.valid).toBeFalse();
    });

    it('should save the variable-rate terms', async () => {
      await setup();
      spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      pick('Variable');
      component.mortgageForm.patchValue(SAMPLE_VARIABLE_MORTGAGE);
      fixture.detectChanges();

      (el.querySelector('#submit-mortgage-form') as HTMLButtonElement).click();
      expect(mortgageService.formData.value).toEqual(SAMPLE_VARIABLE_MORTGAGE);
    });

    it('should prefill a saved variable mortgage', async () => {
      sessionStorage.setItem('mortgageFormData', JSON.stringify(SAMPLE_VARIABLE_MORTGAGE));
      await setup();
      expect(component.rateType).toBe('variable');
      expect(component.mortgageForm.value.euribor).toBe(2.2);
      expect(el.querySelector('.variable-box')).toBeTruthy();
    });
  });

  describe('editing a saved mortgage', () => {
    it('should stay on the form, prefilled, when the user comes to edit', async () => {
      mortgageService_setBefore = SAMPLE_MORTGAGE;
      await setupAfterNavigation();
      expect(router.navigate).not.toHaveBeenCalledWith(['/features']);
      expect(el.querySelector('h2')?.textContent).toContain('Edita tu hipoteca');
      expect((el.querySelector('#submit-mortgage-form') as HTMLButtonElement).textContent).toContain('Guardar cambios');
      expect((el.querySelector('#interestRate') as HTMLInputElement).value).toBe('2.5');
    });

    it('should stay even when signed in, save the changes and go back to the tools', async () => {
      mortgageService_setBefore = SAMPLE_MORTGAGE;
      await setupAfterNavigation({ uid: 'u1' });
      expect(router.navigate).not.toHaveBeenCalledWith(['/features']);

      component.mortgageForm.patchValue({ interestRate: 3 });
      component.mortgageForm.markAsDirty();
      fixture.detectChanges();
      (el.querySelector('#submit-mortgage-form') as HTMLButtonElement).click();

      expect(mortgageService.formData.value?.interestRate).toBe(3);
      expect(router.navigate).toHaveBeenCalledWith(['/features']);
    });

    it('should cancel without saving', async () => {
      mortgageService_setBefore = SAMPLE_MORTGAGE;
      await setupAfterNavigation();
      component.mortgageForm.patchValue({ interestRate: 9 });
      (el.querySelector('#cancel-edit') as HTMLButtonElement).click();
      expect(mortgageService.formData.value?.interestRate).toBe(2.5);
      expect(router.navigate).toHaveBeenCalledWith(['/features']);
    });

    it('should warn that the selected installment will be cleared', async () => {
      mortgageService_setBefore = SAMPLE_MORTGAGE;
      await setupAfterNavigation();
      mortgageService.setSelectedInstallment({ period: 24, remainingCapital: 170000 });
      component.mortgageForm.markAsDirty();
      fixture.detectChanges();
      expect(el.querySelector('.edit-note')?.textContent).toContain('#24');
    });

    it('should send a signed-in user with a saved mortgage to the tools when the app opens here', async () => {
      mortgageService_setBefore = SAMPLE_MORTGAGE;
      await setupAfterNavigation({ uid: 'u1' }, /* landing */ true);
      expect(router.navigate).toHaveBeenCalledWith(['/features']);
    });

    it('should fill a pristine form when the cloud data arrives later', async () => {
      await setupAfterNavigation();
      expect(component.isEditing).toBeFalse();
      mortgageService.setFormData(SAMPLE_VARIABLE_MORTGAGE);
      fixture.detectChanges();
      expect(component.rateType).toBe('variable');
      expect(component.mortgageForm.value.euribor).toBe(2.2);
    });
  });

  it('should show the warning when redirected from a protected route', async () => {
    await setup();
    mortgageService.setNeedsMortgageDataWarning(true);
    fixture.detectChanges();
    expect(el.querySelector('.warning-banner')).toBeTruthy();
  });
});
