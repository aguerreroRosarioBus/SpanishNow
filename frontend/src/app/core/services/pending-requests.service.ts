import { HttpInterceptorFn } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { finalize } from 'rxjs';

/** Cuántas lecturas (GET) están en curso: con eso una pantalla sabe cuándo tiene todos sus datos. */
@Injectable({ providedIn: 'root' })
export class PendingRequestsService {
  private count = 0;
  get idle(): boolean { return this.count === 0; }
  /** Registra una lectura; devuelve cómo darla por terminada. */
  track(): () => void {
    this.count++;
    let open = true;
    return () => { if (open) { open = false; this.count--; } };
  }
}

export const pendingRequestsInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.method !== 'GET') return next(req);
  return next(req).pipe(finalize(inject(PendingRequestsService).track()));
};
