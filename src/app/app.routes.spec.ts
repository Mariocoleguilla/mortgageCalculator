import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Location } from '@angular/common';
import { routes } from './app.routes';
import { MortgageService } from './services/mortgage.service';
import { clearAppStorage, provideFirebaseFakes, SAMPLE_MORTGAGE } from 'src/testing/test-providers';

describe('app routes', () => {
  let router: Router;
  let location: Location;

  beforeEach(() => {
    clearAppStorage();
    TestBed.configureTestingModule({ providers: [provideRouter(routes), ...provideFirebaseFakes()] });
    router = TestBed.inject(Router);
    location = TestBed.inject(Location);
  });

  afterEach(() => clearAppStorage());

  it('should open the mortgage form at the root URL', async () => {
    await router.navigateByUrl('/');
    expect(location.path()).toBe('/home');
  });

  it('should send the tools to /home while there is no mortgage', async () => {
    await router.navigateByUrl('/table');
    expect(location.path()).toBe('/home');
  });

  it('should open the tools once there is a mortgage', async () => {
    TestBed.inject(MortgageService).setFormData(SAMPLE_MORTGAGE);
    await router.navigateByUrl('/table');
    expect(location.path()).toBe('/table');
  });

  it('should redirect the old recurring simulator to the new one in recurring mode', async () => {
    TestBed.inject(MortgageService).setFormData(SAMPLE_MORTGAGE);
    await router.navigateByUrl('/recurring-simulator');
    expect(location.path()).toBe('/simulator?modo=periodico');
  });

  it('should show the error page for unknown URLs', async () => {
    await router.navigateByUrl('/does-not-exist');
    expect(location.path()).toBe('/does-not-exist');
    expect(router.routerState.snapshot.root.firstChild?.routeConfig?.path).toBe('**');
  });
});
