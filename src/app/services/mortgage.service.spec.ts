import { TestBed } from '@angular/core/testing';
import { MortgageService } from './mortgage.service';
import { AuthService } from './auth.service';
import { DbService } from './db.service';
import { clearAppStorage, FakeAuthService, FakeDbService, provideFirebaseFakes, SAMPLE_MORTGAGE, SAMPLE_VARIABLE_MORTGAGE } from 'src/testing/test-providers';

describe('MortgageService', () => {
  let service: MortgageService;
  let auth: FakeAuthService;
  let db: FakeDbService;

  function createService(): void {
    TestBed.configureTestingModule({ providers: provideFirebaseFakes() });
    service = TestBed.inject(MortgageService);
    auth = TestBed.inject(AuthService) as unknown as FakeAuthService;
    db = TestBed.inject(DbService) as unknown as FakeDbService;
  }

  /** Logs in and waits for the cloud sync triggered by the login to finish. */
  async function login(uid = 'u1'): Promise<void> {
    auth.setUser({ uid });
    await new Promise(resolve => setTimeout(resolve));
  }

  const ROW = { period: 60, remainingCapital: 153256.42 };

  beforeEach(() => clearAppStorage());
  afterEach(() => clearAppStorage());

  it('should start without mortgage data', () => {
    createService();
    expect(service.hasMortgageData).toBeFalse();
    expect(service.formData.value).toBeNull();
  });

  it('should store form data in memory and in sessionStorage', () => {
    createService();
    service.setFormData(SAMPLE_MORTGAGE);

    expect(service.hasMortgageData).toBeTrue();
    expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
    expect(JSON.parse(sessionStorage.getItem('mortgageFormData')!)).toEqual(SAMPLE_MORTGAGE);
  });

  it('should restore form data saved in a previous session', () => {
    sessionStorage.setItem('mortgageFormData', JSON.stringify(SAMPLE_MORTGAGE));
    createService();

    expect(service.hasMortgageData).toBeTrue();
    expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
  });

  it('should discard corrupted session data', () => {
    sessionStorage.setItem('mortgageFormData', '{not json');
    createService();

    expect(service.hasMortgageData).toBeFalse();
    expect(sessionStorage.getItem('mortgageFormData')).toBeNull();
  });

  it('should not sync to the cloud when nobody is logged in', () => {
    createService();
    service.setFormData(SAMPLE_MORTGAGE);
    expect(db.saveMortgageData).not.toHaveBeenCalled();
  });

  it('should sync to the cloud when a user is logged in', () => {
    createService();
    auth.setUser({ uid: 'u1' });
    service.setFormData(SAMPLE_MORTGAGE);
    expect(db.saveMortgageData).toHaveBeenCalledWith('u1', SAMPLE_MORTGAGE);
  });

  it('should load cloud data after login', async () => {
    createService();
    db.cloudData = { mortgage: SAMPLE_MORTGAGE, savings: { monthlySalary: 2000 } };
    auth.setUser({ uid: 'u1' });
    await db.getUserData.calls.mostRecent().returnValue;
    await Promise.resolve();

    expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
    expect(service.hasMortgageData).toBeTrue();
    expect(service.savingsData.value).toEqual({ monthlySalary: 2000 });
  });

  it('should persist and clear the selected installment', () => {
    createService();
    const row = { period: 12, remainingCapital: 175000 };

    service.setSelectedInstallment(row);
    expect(service.selectedInstallment.value).toEqual(row);
    expect(sessionStorage.getItem('mortgageSelectedInstallment')).not.toBeNull();

    service.clearSelectedInstallment();
    expect(service.selectedInstallment.value).toBeNull();
    expect(sessionStorage.getItem('mortgageSelectedInstallment')).toBeNull();
  });

  describe('selected installment in the cloud', () => {
    it('should save it when selected while logged in', async () => {
      createService();
      await login();
      service.setSelectedInstallment(ROW);
      expect(db.saveSelectedInstallment).toHaveBeenCalledWith('u1', ROW);
    });

    it('should delete it from the cloud when cleared', async () => {
      createService();
      await login();
      service.setSelectedInstallment(ROW);
      service.clearSelectedInstallment();
      expect(db.saveSelectedInstallment).toHaveBeenCalledWith('u1', null);
    });

    it('should stay local while logged out', () => {
      createService();
      service.setSelectedInstallment(ROW);
      expect(db.saveSelectedInstallment).not.toHaveBeenCalled();
      expect(JSON.parse(sessionStorage.getItem('mortgageSelectedInstallment')!)).toEqual(ROW);
    });

    it('should restore it on login', async () => {
      createService();
      db.cloudData = { mortgage: SAMPLE_MORTGAGE, savings: null, installment: ROW };
      await login();

      expect(service.selectedInstallment.value).toEqual(ROW);
      expect(JSON.parse(sessionStorage.getItem('mortgageSelectedInstallment')!)).toEqual(ROW);
    });

    it('should upload the local installment when the cloud has the same mortgage but no installment', async () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);
      db.cloudData = { mortgage: { ...SAMPLE_MORTGAGE }, savings: null, installment: null };
      await login();

      expect(db.saveSelectedInstallment).toHaveBeenCalledWith('u1', ROW);
      expect(service.selectedInstallment.value).toEqual(ROW);
    });

    it('should drop the local installment when the cloud has a different mortgage', async () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);
      db.cloudData = { mortgage: { ...SAMPLE_MORTGAGE, amount: 250000 }, savings: null, installment: null };
      await login();

      expect(service.formData.value?.amount).toBe(250000);
      expect(service.selectedInstallment.value).toBeNull();
      expect(db.saveSelectedInstallment).not.toHaveBeenCalled();
    });

    it('should upload mortgage and installment when the cloud is empty', async () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);
      db.cloudData = { mortgage: null, savings: null, installment: null };
      await login();

      expect(db.saveMortgageData).toHaveBeenCalledWith('u1', SAMPLE_MORTGAGE);
      expect(db.saveSelectedInstallment).toHaveBeenCalledWith('u1', ROW);
    });
  });

  describe('when the mortgage changes', () => {
    it('should clear an installment picked for a different mortgage', async () => {
      createService();
      await login();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);

      service.setFormData({ ...SAMPLE_MORTGAGE, interestRate: 3 });

      expect(service.selectedInstallment.value).toBeNull();
      expect(db.saveSelectedInstallment).toHaveBeenCalledWith('u1', null);
    });

    it('should keep it when the same mortgage is saved again (even with currency rounding)', () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);

      service.setFormData({ ...SAMPLE_MORTGAGE, amount: SAMPLE_MORTGAGE.amount - 0.0001 });

      expect(service.selectedInstallment.value).toEqual(ROW);
    });

    it('should keep it when a fixed mortgage saved before rate types existed is saved as fixed', () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      service.setSelectedInstallment(ROW);

      service.setFormData({ ...SAMPLE_MORTGAGE, rateType: 'fixed' });

      expect(service.selectedInstallment.value).toEqual(ROW);
    });

    it('should clear it when the rate type or the variable-rate terms change', () => {
      createService();
      service.setFormData(SAMPLE_VARIABLE_MORTGAGE);
      service.setSelectedInstallment(ROW);
      service.setFormData({ ...SAMPLE_VARIABLE_MORTGAGE });
      expect(service.selectedInstallment.value).toEqual(ROW);

      service.setFormData({ ...SAMPLE_VARIABLE_MORTGAGE, euribor: 3 });
      expect(service.selectedInstallment.value).toBeNull();

      service.setSelectedInstallment(ROW);
      service.setFormData({ ...SAMPLE_VARIABLE_MORTGAGE, euribor: 3, rateType: 'mixed' });
      expect(service.selectedInstallment.value).toBeNull();
    });
  });

  describe('loading$', () => {
    it('should be loading while the session is restored and the cloud data downloads', async () => {
      createService();
      const states: boolean[] = [];
      service.loading$.subscribe(l => states.push(l));
      expect(states).toEqual([false]);

      let release!: (v: any) => void;
      db.getUserData.and.returnValue(new Promise(resolve => release = resolve));
      auth.setUser({ uid: 'u1' });
      expect(states[states.length - 1]).toBeTrue();

      release({ mortgage: SAMPLE_MORTGAGE, savings: null, installment: null });
      await new Promise(resolve => setTimeout(resolve));
      expect(states[states.length - 1]).toBeFalse();
      expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
    });

    it('should stop loading even if the cloud read fails', async () => {
      createService();
      spyOn(console, 'error');
      db.getUserData.and.rejectWith(new Error('offline'));
      let loading = true;
      service.loading$.subscribe(l => loading = l);

      auth.setUser({ uid: 'u1' });
      await new Promise(resolve => setTimeout(resolve));

      expect(loading).toBeFalse();
    });

    it('should be loading until Firebase reports the session', () => {
      createService();
      auth.setAuthReady(false);
      let loading = false;
      service.loading$.subscribe(l => loading = l);
      expect(loading).toBeTrue();
      auth.setAuthReady(true);
      expect(loading).toBeFalse();
    });
  });

  describe('cloud errors', () => {
    it('should warn when the cloud data cannot be read', async () => {
      createService();
      db.getUserData.and.rejectWith(new Error('Failed to fetch'));
      await login();
      let message: string | null = null;
      service.cloudError$.subscribe(m => message = m);
      expect(message!).toContain('No se han podido cargar');
      service.dismissCloudError();
      expect(message).toBeNull();
    });

    it('should mention the security rules when Firestore denies access', async () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      db.saveMortgageData.and.rejectWith({ code: 'permission-denied' });
      await login();
      service.setFormData({ ...SAMPLE_MORTGAGE, interestRate: 3 });
      await new Promise(resolve => setTimeout(resolve));
      let message: string | null = null;
      service.cloudError$.subscribe(m => message = m);
      expect(message!).toContain('No se han podido guardar');
      expect(message!).toContain('reglas de Firestore');
    });

    it('should load the readable docs and not overwrite a mortgage it could not read', async () => {
      createService();
      service.setFormData(SAMPLE_MORTGAGE);
      db.cloudData = { mortgage: null, savings: { income: 2000 }, installment: null, failed: ['mortgage'] };
      await login();
      expect(db.saveMortgageData).not.toHaveBeenCalled();
      expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
      expect(service.savingsData.value).toEqual({ income: 2000 });
    });

    it('should load the mortgage even if another doc failed', async () => {
      createService();
      db.cloudData = { mortgage: SAMPLE_MORTGAGE, savings: null, installment: null, failed: ['installment'], error: { code: 'permission-denied' } };
      await login();
      expect(service.formData.value).toEqual(SAMPLE_MORTGAGE);
      let message: string | null = null;
      service.cloudError$.subscribe(m => message = m);
      expect(message!).toContain('(cuota seleccionada)');
      expect(message!).toContain('reglas de Firestore');
      expect(message!).toContain('[permission-denied]');
    });
  });

  it('should delete all the cloud data on clearFormData while logged in', async () => {
    createService();
    await login();
    service.clearFormData();
    expect(db.clearUserData).toHaveBeenCalledWith('u1');
  });

  it('should wipe everything on clearFormData', () => {
    createService();
    service.setFormData(SAMPLE_MORTGAGE);
    service.setSelectedInstallment({ period: 1, remainingCapital: 179000 });
    service.setSavingsData({ monthlySalary: 2000 });

    service.clearFormData();

    expect(service.hasMortgageData).toBeFalse();
    expect(service.formData.value).toBeNull();
    expect(service.selectedInstallment.value).toBeNull();
    expect(service.savingsData.value).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });
});
