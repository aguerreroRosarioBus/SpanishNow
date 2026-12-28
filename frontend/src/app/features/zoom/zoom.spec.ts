import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter, ActivatedRoute, convertToParamMap } from '@angular/router';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { of, Subject, throwError } from 'rxjs';
import { ZoomCardComponent } from './zoom-card.component';
import { ZoomSummaryComponent } from './zoom-summary.component';
import { ZoomSessionComponent } from './zoom-session.component';
import { ZoomApi } from './zoom-api.service';
import { AuthService } from '../../core/services/auth.service';
import { ClassSessionsService } from '../../core/services/class-sessions.service';
import { UserPreferencesService } from '../../core/services/user-preferences.service';
import { FeaturesService } from '../../core/services/features.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { toastText } from '../../shared/testing/toasts';
const account = { status: 'connected', fake: true, accountEmail: 'docente@zoom.invalid', capabilities: { maxMinutes: 120, maxParticipants: 100 }, lastError: null };
const preferences = { preferences: () => ({ timeZone: 'America/Argentina/Cordoba', timeZoneConfirmedAt: '2026-10-20T00:00:00Z' }) };
const session = { id: 7, teacherId: 1, version: 2, status: 'confirmed', minutes: 50, startsAt: '2026-11-02T15:00:00Z', endsAt: '2026-11-02T15:50:00Z',
  teacher: { id: 1, name: 'Docente', timeZone: 'America/New_York' }, timeZone: 'America/New_York', liveClassId: 8, whiteboardJoinCode: 'board' };
function setupCard(api: object = {}, query = {}) {
  TestBed.configureTestingModule({ imports: [ZoomCardComponent], providers: [provideRouter([]),
    { provide: ZoomApi, useValue: { status: () => of(account), sessions: () => of({ items: [] }), error: () => 'Error seguro', ...api } },
    { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
    { provide: FeaturesService, useValue: { load() {}, enabled: () => true } }, { provide: UserPreferencesService, useValue: preferences }] });
  const f = TestBed.createComponent(ZoomCardComponent); f.detectChanges(); return f;
}
function setupSession(api: object = {}, teacher = true) {
  TestBed.configureTestingModule({ imports: [ZoomSessionComponent], providers: [provideRouter([]),
    { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '7' } } } },
    { provide: AuthService, useValue: { currentUser: signal({ id: teacher ? 1 : 2 }) } },
    { provide: UserPreferencesService, useValue: preferences }, { provide: ClassSessionsService, useValue: { get: () => of(session) } },
    { provide: ZoomApi, useValue: { session: () => of({ status: 'needs_attention', manual: false, fake: true }), error: () => 'Error seguro', ...api } }] });
  const f = TestBed.createComponent(ZoomSessionComponent); f.detectChanges(); return f;
}
describe('W08 UI propia', () => {
  it('tarjeta traduce estado/capacidad y exige confirmar antes de desconectar', () => {
    const disconnect = vi.fn(() => of({ ...account, status: 'disconnected', capabilities: null })); const f = setupCard({ disconnect });
    const i18n = TestBed.inject(I18nService); i18n.setLocale('es'); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('120 minutos'); expect(f.nativeElement.textContent).toContain('Conectada');
    // La tarjeta no afirma que la cuenta tenga sala de espera: SpanishNow la activa en cada reunión.
    expect(f.nativeElement.textContent).toContain('SpanishNow activa la sala de espera');
    f.componentInstance.disconnect(); expect(disconnect).not.toHaveBeenCalled();
    f.componentInstance.disconnecting.set(true); i18n.setLocale('en'); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('Disconnect?'); expect(f.componentInstance.disconnecting()).toBe(true);
    f.componentInstance.disconnect(); expect(disconnect).toHaveBeenCalledTimes(1);
  });
  it('D2-03: Reuniones Zoom muestra el instante en la zona confirmada del docente', () => {
    const f = setupCard({ sessions: () => of({ items: [session] }) });
    const i18n = TestBed.inject(I18nService);
    for (const locale of ['es', 'en'] as const) {
      i18n.setLocale(locale);
      f.detectChanges();
      const time = f.nativeElement.querySelector('time') as HTMLElement;
      expect(time.getAttribute('datetime')).toBe(session.startsAt);
      expect(time.textContent).toContain('12:00');
      expect(time.textContent).not.toContain('15:00');
    }
  });

  it('OAuth no duplica solicitudes mientras espera y conserva error recuperable', () => {
    const pending = new Subject<{ url: string; fake: boolean }>(); const connect = vi.fn(() => pending); const f = setupCard({ connect });
    f.componentInstance.connect(); f.componentInstance.connect(); expect(connect).toHaveBeenCalledTimes(1);
    pending.error({ error: { code: 'zoom_busy' } }); f.detectChanges(); expect(toastText()).toBe('Error seguro');
    expect(f.componentInstance.busy()).toBe(false);
  });
  it('confirma el pendiente con sesión y conserva el rechazo de otra cuenta', () => {
    const complete = vi.fn(() => throwError(() => ({ error: { code: 'forbidden' } })));
    const own = { ...account, status: 'disconnected', accountEmail: null, capabilities: null };
    const f = setupCard({ complete, status: () => of(own) }, { zoom: 'confirm', token: 'pendiente' });
    expect(complete).toHaveBeenCalledWith('pendiente');
    // No adopta la cuenta ajena: muestra el estado propio (sin conectar) y mantiene el aviso.
    f.detectChanges();
    expect(f.componentInstance.status()).toEqual(own);
    expect(f.nativeElement.querySelector('[data-testid=zoom-status]')).toBeTruthy();
    expect(f.componentInstance.busy()).toBe(false);
    expect(toastText()).toBe('Error seguro');
  });
  it('cancelación OAuth muestra código traducible sin completar ningún grant', () => {
    const complete = vi.fn(); const f = setupCard({ complete }, { zoom: 'zoom_oauth_denied' });
    expect(complete).not.toHaveBeenCalled(); expect(f.componentInstance.failure()).toEqual({ error: { code: 'zoom_oauth_denied' } });
  });
  it('callback OAuth inválido muestra código traducible sin completar ningún grant', () => {
    const complete = vi.fn(); const f = setupCard({ complete }, { zoom: 'zoom_oauth_invalid' });
    expect(complete).not.toHaveBeenCalled(); expect(f.componentInstance.failure()).toEqual({ error: { code: 'zoom_oauth_invalid' } });
  });
  it('callback con scopes faltantes conserva el código sin completar ningún grant', () => {
    const complete = vi.fn(); const f = setupCard({ complete }, { zoom: 'zoom_oauth_scopes_missing' });
    expect(complete).not.toHaveBeenCalled(); expect(f.componentInstance.failure()).toEqual({ error: { code: 'zoom_oauth_scopes_missing' } });
  });
  it('callback con Zoom no disponible muestra el código sin completar ningún grant', () => {
    const complete = vi.fn(); const f = setupCard({ complete }, { zoom: 'zoom_provider_unavailable' });
    expect(complete).not.toHaveBeenCalled(); expect(f.componentInstance.failure()).toEqual({ error: { code: 'zoom_provider_unavailable' } });
  });
  it('clase separa reunión/pizarra y conserva el borrador manual al cambiar EN/ES', () => {
    const manual = vi.fn(() => of({ manual: true })); const f = setupSession({ manual, join: () => of({ hostUrl: 'https://zoom.us/s/123456789?zak=fake', manual: false }) });
    const c = f.componentInstance; c.manualLink = 'https://zoom.us/j/123456789?pwd=manual';
    TestBed.inject(I18nService).setLocale('en'); f.changeDetectorRef.markForCheck(); f.detectChanges();
    expect(c.manualLink).toContain('pwd=manual'); expect(f.nativeElement.textContent).toContain('Whiteboard');
    c.join(); f.detectChanges(); expect(f.nativeElement.querySelector('a[target=_blank]').getAttribute('rel')).toBe('noopener noreferrer');
    c.saveManual(); expect(manual).toHaveBeenCalledWith(7, 2, 'https://zoom.us/j/123456789?pwd=manual'); expect(c.sync()?.manual).toBe(true);
    expect(c.meeting()).toBeNull();
  });
  it('alumno solo ve acciones de participante, sin gestión de conexión ni enlace manual', () => {
    const f = setupSession({ join: () => of({ joinUrl: 'https://zoom.us/j/123456789', manual: false }) }, false);
    TestBed.inject(I18nService).setLocale('en'); f.detectChanges();
    expect(f.nativeElement.querySelector('form')).toBeNull(); expect(f.nativeElement.textContent).not.toContain('Retry meeting sync');
    f.componentInstance.join(); expect(f.componentInstance.meeting()).toContain('/j/');
  });
  it('clase partida en tramos: un botón por tramo que pide ese tramo y avisa que son reuniones seguidas', () => {
    const parts = [{ index: 1, startsAt: '2026-12-01T12:00:00Z', minutes: 40 }, { index: 2, startsAt: '2026-12-01T12:40:00Z', minutes: 20 }];
    const join = vi.fn((_id: number, part?: number) => of({ joinUrl: `https://zoom.us/j/12345678${part}`, manual: false, part }));
    const f = setupSession({ join, session: () => of({ status: 'ready', manual: false, lastError: null, parts }) }, false);
    TestBed.inject(I18nService).setLocale('es'); f.detectChanges();
    const buttons = Array.from((f.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('[data-testid="zoom-part"]'));
    expect(buttons.map(b => b.textContent!.trim())).toEqual(['Tramo 1 de 2 · 40 min', 'Tramo 2 de 2 · 20 min']);
    expect(f.nativeElement.querySelector('[data-testid="zoom-parts-hint"]').textContent).toContain('2 reuniones seguidas');
    buttons[1].click(); f.detectChanges();
    expect(join).toHaveBeenCalledWith(7, 2);
    expect(f.nativeElement.querySelector('a[target=_blank]').textContent).toContain('Abrir tramo 2');
  });
  it('clase en una sola reunión no muestra tramos', () => {
    const f = setupSession({ session: () => of({ status: 'ready', manual: false, lastError: null }) }, false); f.detectChanges();
    expect(f.nativeElement.querySelector('[data-testid="zoom-part"]')).toBeNull();
  });
  it('error al guardar conserva borrador, no declara sync exitosa', () => {
    const f = setupSession({ manual: () => throwError(() => ({ error: { code: 'version_conflict' } })) });
    f.componentInstance.manualLink = 'https://zoom.us/j/123456789'; f.componentInstance.saveManual();
    expect(f.componentInstance.manualLink).toBe('https://zoom.us/j/123456789'); expect(f.componentInstance.sync()?.status).toBe('needs_attention');
  });
});
describe('W08 API y errores seguros', () => {
  it('traduce errores propios en EN/ES sin mostrar texto libre ni host', () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    const api = TestBed.inject(ZoomApi); const i18n = TestBed.inject(I18nService);
    i18n.setLocale('en'); expect(api.error({ error: { code: 'zoom_capacity_exceeded' } })).toContain('class length');
    expect(api.error({ error: { code: 'provider_unavailable' } })).toContain('not configured');
    expect(api.error({ error: { code: 'zoom_provider_unavailable' } })).toContain('could not complete');
    expect(api.error({ error: { code: 'zoom_oauth_scopes_missing' } })).toContain('requested permissions');
    expect(api.error({ error: { code: 'zoom_waiting_room_disabled' } })).toContain('waiting room');
    i18n.setLocale('es'); expect(api.error({ error: { code: 'zoom_invalid_link' } })).toContain('participante');
    expect(api.error({ error: { code: 'zoom_waiting_room_disabled' } })).toContain('sala de espera');
    expect(api.error({ error: { code: 'provider_unavailable' } })).toContain('todavía no está configurado');
    expect(api.error({ error: { code: 'zoom_provider_unavailable' } })).toContain('no pudo completar');
    expect(api.error({ error: { code: 'zoom_oauth_scopes_missing' } })).toContain('permisos solicitados');
    expect(api.error({ error: { error: 'https://zoom.us/s/secret?zak=secret' } })).not.toContain('secret');
    api.manual(7, 2, null).subscribe(); const request = TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/zoom/sessions/7/manual-link'));
    expect(request.request.method).toBe('PUT'); expect(request.request.body).toEqual({ version: 2, joinUrl: null }); request.flush({ manual: false });
    TestBed.inject(HttpTestingController).verify();
  });
});

describe('Integraciones: resumen de Zoom', () => {
  it('muestra el estado y enlaza a la página de Zoom', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ZoomApi, useValue: { status: () => of(account) } }] });
    const f = TestBed.createComponent(ZoomSummaryComponent); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('docente@zoom.invalid');
    expect(f.nativeElement.querySelector('a').getAttribute('href')).toBe('/teacher/integrations/zoom');
  });
  it('estado como etiqueta, cuenta y capacidad como texto secundario y un solo botón principal', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ZoomApi, useValue: { status: () => of(account) } }] });
    TestBed.inject(I18nService).setLocale('es');
    const f = TestBed.createComponent(ZoomSummaryComponent); f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('[data-testid=zoom-status]')?.classList).toContain('status-success');
    expect(el.querySelector('.int-meta')?.textContent).toContain('Cuenta: docente@zoom.invalid');
    expect(el.textContent).toContain('hasta 120 minutos y 100 personas');
    expect(el.querySelectorAll('.btn-primary').length).toBe(1);
  });
});

describe('Tanda B: acción principal de la tarjeta de Zoom según el estado', () => {
  const buttons = (f: { nativeElement: HTMLElement }) => Array.from(f.nativeElement.querySelectorAll<HTMLButtonElement>('.zoom-actions button')).map(b => ({ text: b.textContent!.trim(), primary: b.classList.contains('btn-primary') }));
  const withStatus = (status: string) => { const f = setupCard({ status: () => of({ ...account, status }) }); TestBed.inject(I18nService).setLocale('es'); f.detectChanges(); return f; };
  it('conectada: Actualizar es lo principal y «Conectar Zoom» no aparece (Reconectar queda secundario)', () => {
    const list = buttons(withStatus('connected'));
    expect(list).toEqual([{ text: 'Reconectar Zoom', primary: false }, { text: 'Desconectar Zoom', primary: false }, { text: 'Actualizar', primary: true }]);
    expect(list.some(b => b.text === 'Conectar Zoom')).toBe(false);
  });
  it('desconectada: Conectar Zoom es lo principal y no hay Desconectar', () => {
    expect(buttons(withStatus('disconnected'))).toEqual([{ text: 'Conectar Zoom', primary: true }, { text: 'Actualizar', primary: false }]);
  });
  it('con problema (requiere atención): Reconectar Zoom es lo principal', () => {
    expect(buttons(withStatus('needs_attention'))).toEqual([{ text: 'Reconectar Zoom', primary: true }, { text: 'Desconectar Zoom', primary: false }, { text: 'Actualizar', primary: false }]);
  });
});

describe('Tanda B: pantalla de la reunión distingue «sin crear» de «Zoom desconectado» y ofrece salida', () => {
  const state = (sync: object, teacher = true) => {
    const f = setupSession({ session: () => of(sync) }, teacher); TestBed.inject(I18nService).setLocale('es'); f.detectChanges(); return f;
  };
  const text = (f: { nativeElement: HTMLElement }) => f.nativeElement.textContent!.replace(/\s+/g, ' ');
  const joinDisabled = (f: { nativeElement: HTMLElement }) => Array.from(f.nativeElement.querySelectorAll<HTMLButtonElement>('.zoom-actions button')).find(b => b.textContent!.trim() === 'Reunión')!.disabled;
  it('sin reunión creada (pendiente o sin motivo): dice que todavía se crea, no «Zoom no está disponible», y no deja entrar', () => {
    for (const sync of [{ status: 'pending', manual: false, lastError: null }, { status: 'needs_attention', manual: false, lastError: null }]) {
      TestBed.resetTestingModule();
      const f = state(sync);
      expect(f.nativeElement.querySelector('[data-testid=zoom-state-syncing]')).toBeTruthy();
      expect(text(f)).toContain('se está creando o sincronizando'); expect(text(f)).not.toContain('Zoom no está disponible');
      expect(joinDisabled(f)).toBe(true);
      expect(f.nativeElement.querySelector('a[href="/schedule?sessionId=7"]')).toBeTruthy();
    }
  });
  it('Zoom desconectado: la docente va a reconectar; la alumna solo ve que el docente debe hacerlo', () => {
    const sync = { status: 'needs_attention', manual: false, lastError: 'integration_not_connected' };
    const teacher = state(sync);
    expect(teacher.nativeElement.querySelector('[data-testid=zoom-state-disconnected]')).toBeTruthy();
    expect(teacher.nativeElement.querySelector('a[href="/teacher/integrations/zoom"]')).toBeTruthy();
    TestBed.resetTestingModule();
    const student = state(sync, false);
    expect(text(student)).toContain('el docente debe reconectar Zoom');
    expect(student.nativeElement.querySelector('a[href="/teacher/integrations/zoom"]')).toBeNull();
  });
  it('lista o con enlace manual permite entrar', () => {
    expect(joinDisabled(state({ status: 'ready', manual: false, lastError: null }))).toBe(false);
    TestBed.resetTestingModule();
    expect(joinDisabled(state({ status: 'needs_attention', manual: true, lastError: null }))).toBe(false);
  });
  it('si falla la lectura de la clase ofrece reintentar y volver a la Agenda; si solo falla el estado, la clase sigue visible', () => {
    TestBed.configureTestingModule({ imports: [ZoomSessionComponent], providers: [provideRouter([]),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => '7' } } } },
      { provide: AuthService, useValue: { currentUser: signal({ id: 1 }) } }, { provide: UserPreferencesService, useValue: preferences },
      { provide: ClassSessionsService, useValue: { get: vi.fn().mockReturnValueOnce(throwError(() => ({ status: 0 }))).mockReturnValue(of(session)) } },
      { provide: ZoomApi, useValue: { session: vi.fn().mockReturnValueOnce(of({ status: 'pending', manual: false })).mockReturnValue(throwError(() => ({ status: 500 }))), error: () => 'Error seguro' } }] });
    const f = TestBed.createComponent(ZoomSessionComponent); f.detectChanges();
    expect(f.nativeElement.querySelector('[data-testid=zoom-recovery]')).toBeTruthy();
    expect(f.nativeElement.querySelector('[data-testid=zoom-recovery] a').getAttribute('href')).toBe('/schedule');
    f.nativeElement.querySelector('[data-testid=zoom-recovery] button').click(); f.detectChanges();
    expect(f.componentInstance.session()).toBeTruthy(); expect(f.nativeElement.querySelector('[data-testid=zoom-recovery]')).toBeNull();
    expect(f.nativeElement.querySelector('[data-testid=zoom-sync-failure]')).toBeTruthy();
  });
});
