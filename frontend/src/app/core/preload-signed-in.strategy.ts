import { Injectable, inject } from '@angular/core';
import { PreloadingStrategy, Route } from '@angular/router';
import { EMPTY, Observable } from 'rxjs';
import { AuthService } from './services/auth.service';

/** Con la sesión iniciada descarga el resto de las pantallas en segundo plano, para que cambiar de sección no espere. */
@Injectable({ providedIn: 'root' })
export class PreloadSignedInStrategy implements PreloadingStrategy {
  private auth = inject(AuthService);
  preload(_route: Route, load: () => Observable<unknown>): Observable<unknown> { return this.auth.currentUser() ? load() : EMPTY; }
}
