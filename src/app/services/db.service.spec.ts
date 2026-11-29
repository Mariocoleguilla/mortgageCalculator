import { TestBed } from '@angular/core/testing';
import { DbService } from './db.service';
import { AuthService } from './auth.service';
import { clearAppStorage, FakeAuthService } from 'src/testing/test-providers';

// FakeAuthService runs in mock mode, so DbService stores documents in localStorage
// with the same semantics it applies to Firestore.
describe('DbService (mock storage)', () => {
  let db: DbService;
  const ROW = { period: 60, remainingCapital: 153256.42 };

  beforeEach(() => {
    clearAppStorage();
    // Real DbService; only auth is faked (mock mode → localStorage)
    TestBed.configureTestingModule({ providers: [{ provide: AuthService, useClass: FakeAuthService }] });
    db = TestBed.inject(DbService);
  });

  afterEach(() => clearAppStorage());

  it('should return empty data for a new user', async () => {
    expect(await db.getUserData('u1')).toEqual({ mortgage: null, savings: null, installment: null });
  });

  it('should save and read back the selected installment', async () => {
    await db.saveSelectedInstallment('u1', ROW);
    expect((await db.getUserData('u1'))!.installment).toEqual(ROW);
  });

  it('should keep each user separate', async () => {
    await db.saveSelectedInstallment('u1', ROW);
    expect((await db.getUserData('u2'))!.installment).toBeNull();
  });

  it('should delete a document when saving null or an empty object', async () => {
    await db.saveSelectedInstallment('u1', ROW);
    await db.saveMortgageData('u1', { amount: 1 });
    await db.saveSelectedInstallment('u1', null);
    await db.saveMortgageData('u1', {});

    const data = await db.getUserData('u1');
    expect(data!.installment).toBeNull();
    expect(data!.mortgage).toBeNull();
  });

  it('should clear every document of the user', async () => {
    await db.saveMortgageData('u1', { amount: 1 });
    await db.saveSavingsData('u1', { monthlySalary: 2000 });
    await db.saveSelectedInstallment('u1', ROW);

    await db.clearUserData('u1');

    expect(await db.getUserData('u1')).toEqual({ mortgage: null, savings: null, installment: null });
  });
});
