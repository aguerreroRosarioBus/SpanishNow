import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, of, switchMap } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { PackageLink, PackagesService } from './packages.service';
import { formatPackageValidity } from './package-validity';

@Component({
  standalone: true, imports: [RouterLink, TranslatePipe],
  template: `
    <main class="container py-5">
      <article class="card shadow-sm mx-auto p-4 p-md-5">
        @if (page(); as p) {
          <p class="text-primary fw-semibold">{{ 'packages.link.with' | t:{ name:p.teacher.name } }}</p>
          <h1 class="h2">{{ i18n.locale()==='es' ? p.nameEs : p.nameEn }}</h1>
          <p>{{ i18n.locale()==='es' ? p.descriptionEs : p.descriptionEn }}</p>
          <div class="border-top border-bottom py-3 mb-3">
            <strong>{{ p.sessionsCount }} × {{ p.minutesPerSession }} min</strong>
            <p class="mb-0">{{ 'packages.ui.validity' | t }} · {{ validity(i18n,p.validityHours) }} {{ 'packages.ui.fromPayment' | t }}</p>
          </div>
          <p><strong class="fs-3">{{ i18n.formatMoney(p.priceAmount,p.currency) }}</strong> · {{ 'packages.ui.onePayment' | t }}</p>
          <p>{{ 'packages.link.hint' | t }}</p>
          @if (!auth.currentUser()) {
            <a class="btn btn-primary btn-lg" routerLink="/auth/register" [queryParams]="{returnUrl:'/p/'+id}">{{ 'auth.createAccount' | t }}</a>
            <a class="btn btn-link mt-2" routerLink="/auth/login" [queryParams]="{returnUrl:'/p/'+id}">{{ 'auth.signIn' | t }}</a>
          } @else if (auth.currentUser()?.role==='student' && !auth.impersonating()) {
            <button class="btn btn-primary btn-lg" [disabled]="busy()" (click)="buy(p)">{{ 'packages.link.buy' | t }}</button>
          } @else { <p role="status">{{ 'packages.link.student' | t }}</p> }
        } @else if (!error()) { <div class="spinner-border" role="status"></div> }
        @if (error()) {
          <p class="mt-3 text-danger" role="alert">{{ error() }}</p>
          <a [href]="'p/'+id">{{ 'packages.link.again' | t }}</a>
        }
      </article>
    </main>`,
  styles: ['article { max-width: 34rem; overflow-wrap: anywhere; border-radius: 1.25rem; }']
})
export class PackageLinkComponent {
  readonly auth = inject(AuthService);
  readonly i18n = inject(I18nService);
  private readonly api = inject(PackagesService);
  private readonly router = inject(Router);
  readonly validity = formatPackageValidity;
  readonly page = signal<PackageLink|null>(null);
  readonly busy = signal(false);
  readonly error = signal('');
  id = 0;
  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed(), switchMap(params => {
      this.page.set(null);
      this.error.set('');
      this.id = Number(params.get('id'));
      return Number.isSafeInteger(this.id) && this.id > 0
        ? this.api.link(this.id).pipe(catchError(() => of(null))) : of(null);
    })).subscribe(page => {
      this.page.set(page);
      if (!page) this.error.set(this.i18n.t('packages.link.unavailable'));
    });
  }
  buy(page:PackageLink) {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.claim(this.id,page.versionId).subscribe({
      next: offer => void this.router.navigate(['/class-offers',offer.id]),
      error: err => { this.busy.set(false); this.error.set(this.api.error(err)); }
    });
  }
}
