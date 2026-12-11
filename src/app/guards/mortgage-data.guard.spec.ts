import { TestBed } from '@angular/core/testing';
import { ActivatedRouteSnapshot, provideRouter, Router, RouterStateSnapshot, UrlTree } from '@angular/router';
import { isObservable, Observable } from 'rxjs';
import { mortgageDataGuard } from './mortgage-data.guard';
import { MortgageService } from '../services/mortgage.service';
import { AuthService } from '../services/auth.service';
import { DbService } from '../services/db.service';
import {
  clearAppStorage, FakeAuthService, FakeDbService, provideFirebaseFakes, SAMPLE_MORTGAGE,
} from 'src/testing/test-providers';

describe('mortgageDataGuard', () => {
  let service: MortgageService;
  let auth: FakeAuthService;

  /** Runs the guard and collects what it emits (synchronously, or later). */
  function run(): { value: boolean | UrlTree | undefined } {
    const out: { value: boolean | UrlTree | undefined } = { value: undefined };
    const result = TestBed.runInInjectionContext(() =>
      mortgageDataGuard({} as ActivatedRouteSnapshot, {} as RouterStateSnapshot));
    expect(isObservable(result)).toBeTrue();
    (result as Observable<boolean | UrlTree>).subscribe(v => out.value = v);
    return out;
  }

  beforeEach(() => {
    clearAppStorage();
    TestBed.configureTestingModule({ providers: [provideRouter([]), ...provideFirebaseFakes()] });
    service = TestBed.inject(MortgageService);
    auth = TestBed.inject(AuthService) as unknown as FakeAuthService;
  });

  afterEach(() => clearAppStorage());

  it('should allow navigation when there is mortgage data', () => {
    service.setFormData(SAMPLE_MORTGAGE);
    expect(run().value).toBeTrue();
  });

  it('should redirect to /home and flag the warning when there is no data', () => {
    let warning = false;
    service.needsMortgageDataWarning$.subscribe(v => warning = v);

    const result = run().value;

    expect(result instanceof UrlTree).toBeTrue();
    expect(TestBed.inject(Router).serializeUrl(result as UrlTree)).toBe('/home');
    expect(warning).toBeTrue();
  });

  it('should wait for Firebase and let a signed-in user in once the cloud mortgage arrives', async () => {
    const db = TestBed.inject(DbService) as unknown as FakeDbService;
    db.cloudData = { mortgage: SAMPLE_MORTGAGE, savings: null, installment: null };
    auth.setAuthReady(false);

    const out = run();
    expect(out.value).toBeUndefined(); // still restoring the session

    auth.setUser({ uid: 'u1' });
    auth.setAuthReady(true);
    await new Promise(resolve => setTimeout(resolve));

    expect(out.value).toBeTrue();
  });
});
