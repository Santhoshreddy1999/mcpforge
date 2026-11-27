import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { SessionService } from './session.service';

/** The session is restored by an app initializer, so these checks are synchronous. */
export const authGuard: CanActivateFn = (_route, state) => {
  if (inject(SessionService).isAuthenticated()) return true;
  return inject(Router).createUrlTree(['/login'], {
    queryParams: state.url && state.url !== '/' ? { returnUrl: state.url } : {},
  });
};

export const guestGuard: CanActivateFn = () => {
  if (!inject(SessionService).isAuthenticated()) return true;
  return inject(Router).createUrlTree(['/overview']);
};
