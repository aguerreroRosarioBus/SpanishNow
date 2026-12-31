import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../services/auth.service';
/** Keep an invitation through login without accepting redirects to external sites. */
export const liveAuthGuard: CanActivateFn = (_route, state) => inject(AuthService).isAuthenticated()
  ? true : inject(Router).createUrlTree(['/auth/login'], { queryParams: { returnUrl: state.url } });
export const liveReturnUrl = (value: string | null): string | null => value && (/^\/live(?:\/|\?|$)/.test(value) || /^\/p\/[1-9]\d*$/.test(value) || FREE_START.test(value) || COURSE_PLAY.test(value)) && !/[\\\u0000-\u001f]/.test(value) ? value : null;
/** Página de un curso gratis desde la que se quiso empezar: al volver con cuenta, se inscribe y abre el curso. */
const COURSE_PLAY = /^\/student\/course\/\d+\/play$/;
const FREE_START = /^\/courses\/[\w-]+\?start=1$/;
