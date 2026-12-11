import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { filter, map, take } from 'rxjs';
import { MortgageService } from '../services/mortgage.service';

/**
 * The tools need a mortgage. Waits until Firebase has restored the session and loaded the
 * user's data, so a direct link (e.g. #/table) works for a signed-in user on a fresh visit.
 */
export const mortgageDataGuard: CanActivateFn = () => {
  const mortgageService = inject(MortgageService);
  const router = inject(Router);

  return mortgageService.loading$.pipe(
    filter(loading => !loading),
    take(1),
    map(() => {
      if (mortgageService.hasMortgageData) return true;
      mortgageService.setNeedsMortgageDataWarning(true);
      return router.createUrlTree(['/home']);
    }),
  );
};
