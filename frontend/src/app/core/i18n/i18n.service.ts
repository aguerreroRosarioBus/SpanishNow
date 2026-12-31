import { DOCUMENT } from '@angular/common';
import { computed, effect, inject, Injectable, InjectionToken } from '@angular/core';
import { signal } from '@angular/core';
import { Subject } from 'rxjs';
import { EN } from './catalogs/en';
import { ES } from './catalogs/es';
import { isLocale, Locale, resolveLocale, TranslationBundle, TranslationParams } from './i18n.types';

export const LOCALE_STORAGE_KEY = 'spanishnow.locale';
/** Registrar los bundles de cada paquete en el inyector raíz con multi: true. */
export const I18N_CATALOGS = new InjectionToken<readonly TranslationBundle[]>('I18N_CATALOGS');

@Injectable({ providedIn: 'root' })
export class I18nService {
  private readonly document = inject(DOCUMENT);
  private readonly bundles = inject(I18N_CATALOGS, { optional: true }) ?? [];
  private readonly catalogs: Record<Locale, Record<string, import('./i18n.types').TranslationMessage>> = this.mergeCatalogs();
  private readonly anonymousLocale = signal(this.initialLocale());
  private readonly explicitLocale = signal<Locale | null>(null);
  private readonly accountLocale = signal<Locale | null>(null);
  private readonly changes = new Subject<Locale>();
  readonly localeChanges = this.changes.asObservable();
  readonly explicitChoice = this.explicitLocale.asReadonly();
  readonly locale = computed(() => this.explicitLocale() ?? this.accountLocale() ?? this.anonymousLocale());
  readonly intlLocale = computed(() => this.locale() === 'es' ? 'es-AR' : 'en-US');

  constructor() {
    this.updateDocument();
    effect(() => this.updateDocument());
  }

  /** No navega, recarga ni modifica ningún estado de contenido, dinero o zona. */
  setLocale(locale: Locale): void {
    if (!isLocale(locale)) return;
    this.explicitLocale.set(locale);
    this.anonymousLocale.set(locale);
    try { this.document.defaultView?.localStorage.setItem(LOCALE_STORAGE_KEY, locale); } catch {
      // El selector sigue funcionando en memoria si el navegador bloquea storage.
    }
    this.changes.next(locale);
  }

  /** El servidor no reemplaza una elección explícita hecha mientras cargaba la cuenta. */
  setAccountLocale(locale: Locale | null): void {
    this.accountLocale.set(isLocale(locale) ? locale : null);
  }

  /** Al salir/cambiar de cuenta se descarta la prioridad explícita de la sesión anterior. */
  resetAccountLocale(clearExplicit = true): void {
    this.accountLocale.set(null);
    if (clearExplicit) this.explicitLocale.set(null);
  }

  /** Si la clave existe en algún catálogo registrado (base o bundles de I18N_CATALOGS). */
  has(key: string): boolean { return Object.hasOwn(this.catalogs.en, key) || Object.hasOwn(this.catalogs.es, key); }

  t(key: string, params: TranslationParams = {}): string {
    const catalog = this.catalogs[this.locale()];
    const fallback = !Object.hasOwn(catalog, key) && this.locale() !== 'en';
    const message = Object.hasOwn(catalog, key) ? catalog[key]
      : Object.hasOwn(this.catalogs.en, key) ? this.catalogs.en[key] : undefined;
    if (message === undefined) return `[${key}]`;
    let template: string;
    if (typeof message === 'string') {
      template = message;
    } else {
      const count = params['count'];
      if (typeof count !== 'number' || !Number.isFinite(count)) return `[${key}:count]`;
      const exact = `=${count}` as const;
      const category = new Intl.PluralRules(fallback ? 'en-US' : this.intlLocale()).select(count);
      template = message[exact] ?? message[category] ?? message.other;
    }
    // Texto plano: nunca HTML, expresiones ni traducción de contenido del usuario.
    const translated = template.replace(/\{([a-zA-Z][\w]*)\}/g, (token, name: string) =>
      Object.hasOwn(params, name) ? String(params[name]) : token);
    return fallback ? `${translated} [EN]` : translated;
  }

  /** Traduce únicamente códigos conocidos. No inspecciona ni traduce excepciones arbitrarias. */
  errorMessage(error: unknown, fallbackKey = 'errors.unexpected'): string {
    const response = error as { status?: number; error?: { code?: unknown; params?: unknown } } | null;
    const code = response?.error?.code;
    if (typeof code === 'string' && Object.hasOwn(this.catalogs.en, `errors.${code}`)) {
      const rawParams = response?.error?.params;
      const params: Record<string, string | number> = {};
      if (rawParams && typeof rawParams === 'object') {
        for (const [key, value] of Object.entries(rawParams)) {
          if (typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))) params[key] = value;
        }
      }
      return this.t(`errors.${code}`, params);
    }
    if (response?.status === 0) return this.t('errors.network');
    const byStatus = response?.status === 403 ? 'errors.forbidden' : response?.status === 409 ? 'errors.version_conflict' : response?.status === 429 ? 'errors.rate_limited' : null;
    return this.t(byStatus ?? fallbackKey);
  }

  formatNumber(value: number, options?: Intl.NumberFormatOptions): string {
    return new Intl.NumberFormat(this.intlLocale(), options).format(value);
  }

  /** Unidades menores ISO: USD 9000 → USD 90. No convierte moneda ni redondea el dato. */
  formatMoney(amount: number, currency: string): string {
    if (!Number.isSafeInteger(amount)) throw new RangeError('El importe debe ser un entero seguro');
    const formatter = new Intl.NumberFormat(this.intlLocale(), {
      style: 'currency', currency: currency.toUpperCase(), currencyDisplay: 'code'
    });
    const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2;
    return formatter.format(amount / (10 ** digits));
  }

  /** La zona siempre es explícita e independiente del idioma. No convierte horas de pared. */
  formatInstant(instant: string | number | Date, timeZone: string, options?: Intl.DateTimeFormatOptions): string {
    if (!timeZone || (typeof instant === 'string' && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(instant))) {
      throw new RangeError('Se requiere un instante con offset y una zona explícita');
    }
    const date = instant instanceof Date ? instant : new Date(instant);
    if (!Number.isFinite(date.getTime())) throw new RangeError('Instante inválido');
    const defaults: Intl.DateTimeFormatOptions = options?.dateStyle || options?.timeStyle ? {} : {
      year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
      timeZoneName: 'short'
    };
    // 24 horas y «23 oct 2026» en toda la plataforma, como la agenda.
    const withTime = !options?.dateStyle || !!options.timeStyle;
    const text = new Intl.DateTimeFormat(this.intlLocale(), { ...(withTime ? { hourCycle: 'h23' as const } : {}), ...defaults, ...options, timeZone }).format(date);
    const long = [options?.dateStyle, options?.month].some(style => style === 'long' || style === 'full');
    return long ? text : text.replace(/(\d{1,2}) de (\p{L}{3,4}) de (\d{4})/u, '$1 $2 $3');
  }

  private initialLocale(): Locale {
    const view = this.document.defaultView;
    let stored: string | null = null;
    try { stored = view?.localStorage.getItem(LOCALE_STORAGE_KEY) ?? null; } catch { /* modo privado */ }
    return resolveLocale(stored, view?.navigator.languages?.length
      ? view.navigator.languages : [view?.navigator.language ?? 'en']);
  }

  private updateDocument(): void {
    this.document.documentElement.lang = this.locale();
  }

  private readonly added = new Set<TranslationBundle>();
  /** Suma los textos de una pantalla diferida al abrirla, para no cargarlos al entrar a la plataforma. Repetirlo no hace nada. */
  add(bundle: TranslationBundle): void {
    if (this.added.has(bundle) || this.bundles.includes(bundle)) return;
    this.merge(this.catalogs, bundle); this.added.add(bundle);
  }

  private mergeCatalogs(): Record<Locale, Record<string, import('./i18n.types').TranslationMessage>> {
    const result: Record<Locale, Record<string, import('./i18n.types').TranslationMessage>> = {
      en: { ...EN }, es: { ...ES }
    };
    for (const bundle of this.bundles) this.merge(result, bundle);
    return result;
  }

  private merge(result: Record<Locale, Record<string, import('./i18n.types').TranslationMessage>>, bundle: TranslationBundle): void {
    for (const locale of ['en', 'es'] as const) {
      for (const key of Object.keys(bundle[locale])) if (Object.hasOwn(result[locale], key)) throw new Error(`Clave I18N duplicada: ${locale}:${key}`);
      Object.assign(result[locale], bundle[locale]);
    }
  }
}
