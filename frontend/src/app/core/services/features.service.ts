import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';

export type FeatureName = 'chat' | 'class_packages' | 'class_scheduling' | 'google_calendar' | 'zoom';

const CACHE_KEY = 'spanishnow.features';
type Flags = Partial<Record<FeatureName, boolean>>;
function cached(): Flags | null {
  try { const value = JSON.parse(localStorage.getItem(CACHE_KEY) ?? 'null'); return value && typeof value === 'object' ? value : null; } catch { return null; }
}

/**
 * Módulos de clases/chat encendidos en el backend (GET /api/features, CONTRATO.md §11). Sin respuesta = apagados.
 * Mientras contesta vale la última respuesta, para que el menú se dibuje completo; el permiso real lo decide siempre el servidor.
 */
@Injectable({ providedIn: 'root' })
export class FeaturesService {
  private http = inject(HttpClient);
  private readonly flags = signal<Flags>(cached() ?? {});
  /** Ya se sabe qué módulos hay (respuesta actual o la anterior). */
  readonly known = signal(cached() !== null);
  private loaded = false;

  load(): void {
    if (this.loaded) return;
    this.loaded = true;
    this.http.get<Flags>(`${environment.apiUrl}/features`).subscribe({
      next: flags => {
        this.flags.set(flags ?? {}); this.known.set(true);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(flags ?? {})); } catch { /* Sin almacenamiento: se consulta cada vez. */ }
      },
      error: () => { this.loaded = false; this.flags.set({}); this.known.set(true); }
    });
  }

  enabled(name: FeatureName): boolean { return this.flags()[name] === true; }
}
