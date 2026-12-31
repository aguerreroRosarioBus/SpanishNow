import { Component, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of, switchMap } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { PackageLink, PackagesService } from './packages.service';
import { formatPackageValidity } from './package-validity';
import { firstName, packageTitle, perClass, shortMoney } from './package-text';
import { Perk, PerkListComponent } from './perk-list.component';
import { TeacherPhotoComponent } from './teacher-photo.component';

interface SalesPause { teacher: string; photoUrl: string | null; websiteUrl: string | null }

/** Página de compra de un paquete: se abre desde la página del docente o desde un enlace compartido. */
@Component({
  imports: [RouterLink, TranslatePipe, IconComponent, PerkListComponent, TeacherPhotoComponent],
  templateUrl: './package-link.component.html',
  styleUrl: './package-link.component.scss'
})
export class PackageLinkComponent {
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  private readonly api = inject(PackagesService);
  private readonly router = inject(Router);
  readonly page = signal<PackageLink|null>(null);
  readonly paused = signal<SalesPause|null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly website = computed(() => this.page()?.teacher.websiteUrl ?? this.paused()?.websiteUrl ?? null);
  readonly title = computed(() => { const p = this.page(); return p ? packageTitle(this.i18n, p) : ''; });
  readonly description = computed(() => {
    const p = this.page();
    return (this.i18n.locale() === 'es' ? p?.descriptionEs : p?.descriptionEn)?.trim() || this.i18n.t('packages.shop.about');
  });
  readonly price = computed(() => { const p = this.page(); return p ? shortMoney(this.i18n, p.priceAmount, p.currency) : ''; });
  readonly eachClass = computed(() => { const p = this.page(); return p ? perClass(this.i18n, p, p.priceAmount, p.currency) : ''; });
  readonly perks = computed<Perk[]>(() => {
    const p = this.page();
    if (!p) return [];
    const t = (key: string, params: Record<string, string | number> = {}) => this.i18n.t('packages.shop.' + key, { count: p.sessionsCount, name: firstName(p.teacher.name), ...params });
    const perk = (icon: string, key: string, params?: Record<string, string | number>): Perk => ({ icon, title: t(key, params), text: t(key + 'Text') });
    return [
      perk('calendar', 'times'),
      perk('clock', 'validity', { period: formatPackageValidity(this.i18n, p.validityHours) }),
      ...(p.refundWindowHours ? [perk('rotate-ccw', 'refund', { period: formatPackageValidity(this.i18n, p.refundWindowHours) })] : []),
      perk('message-square', 'chat'),
    ];
  });
  readonly firstName = firstName;
  id = 0;
  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed(), switchMap(params => {
      this.page.set(null);
      this.paused.set(null);
      this.error.set('');
      this.id = Number(params.get('id'));
      return Number.isSafeInteger(this.id) && this.id > 0
        ? this.api.link(this.id).pipe(catchError(error => { this.showPause(error); return of(null); })) : of(null);
    })).subscribe(page => {
      this.page.set(page);
      if (!page && !this.paused()) this.error.set(this.i18n.t('packages.link.unavailable'));
    });
  }
  buy(page:PackageLink) {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.claim(this.id,page.versionId).subscribe({
      next: offer => void this.router.navigate(['/class-offers',offer.id]),
      error: err => { this.busy.set(false); if (!this.showPause(err)) this.error.set(this.api.error(err)); }
    });
  }
  /** Las ventas en pausa se explican en su propia pantalla; cualquier otro error sigue su curso. */
  private showPause(error: unknown): boolean {
    const body = (error as { error?: { code?: string; params?: Partial<SalesPause> } })?.error;
    if (body?.code !== 'sales_paused' || !body.params?.teacher) return false;
    this.page.set(null);
    this.paused.set({ teacher: body.params.teacher, photoUrl: body.params.photoUrl ?? null, websiteUrl: body.params.websiteUrl ?? null });
    return true;
  }
}
