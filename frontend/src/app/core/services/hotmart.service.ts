import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';

export interface HotmartSetup {
  /** URL del webhook de Hotmart (Herramientas → Webhook). Solo llega a quien administra Hotmart (`canManage`). */
  webhookUrl?: string;
  /** Si el servidor ya tiene el token (HOTMART_HOTTOK). */
  configured: boolean;
  /** Tiene el permiso class_packages.manage_all: ve y administra el webhook de la cuenta única de Hotmart. */
  canManage: boolean;
}

export interface TeacherHotmartConnection {
  webhookUrl: string | null;
  pending: boolean;
  verifiedAt: string | null;
}

export interface HotmartProduct {
  id: string;
  name: string | null;
}

export interface HotmartOffer {
  code: string;
  name: string | null;
  /** Importe en la unidad mínima de su moneda. */
  price: { amount: number; currency: string } | null;
  /** Enlace de pago del producto, si Hotmart lo informa. */
  url: string | null;
}

/** Datos para configurar Hotmart (solo docente; el webhook, solo quien administra Hotmart). */
@Injectable({ providedIn: 'root' })
export class HotmartService {
  private http = inject(HttpClient);

  setup(): Observable<HotmartSetup> {
    return this.http.get<HotmartSetup>(`${environment.apiUrl}/teacher/hotmart`);
  }

  connection(): Observable<TeacherHotmartConnection> {
    return this.http.get<TeacherHotmartConnection>(`${environment.apiUrl}/teacher/hotmart/connection`);
  }

  /** La conexión con la API (la misma de los paquetes): con ella se eligen producto y oferta. */
  apiStatus(): Observable<{ connected: boolean }> {
    return this.http.get<{ connected: boolean }>(`${environment.apiUrl}/teacher/hotmart/api`);
  }

  products(): Observable<HotmartProduct[]> {
    return this.http.get<HotmartProduct[]>(`${environment.apiUrl}/teacher/hotmart/api/products`);
  }

  offers(productId: string): Observable<HotmartOffer[]> {
    return this.http.get<HotmartOffer[]>(`${environment.apiUrl}/teacher/hotmart/api/products/${encodeURIComponent(productId)}/offers`);
  }

  saveKey(hottok: string): Observable<TeacherHotmartConnection> {
    return this.http.put<TeacherHotmartConnection>(`${environment.apiUrl}/teacher/hotmart/connection`, { hottok });
  }
}
