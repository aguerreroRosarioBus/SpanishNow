import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ToastService } from '../../core/services/toast.service';
import { CompleteTemplate, PackageTemplate, PaymentMethod } from './packages.model';
import { shortMoney } from './package-text';
import { PaymentMethodComponent, paymentReady } from './payment-method.component';
import { PackagesService } from './packages.service';

/** Cómo se paga un paquete cuando el alumno lo compra desde su enlace. */
@Component({
  selector: 'app-package-payment',
  imports: [TranslatePipe, PaymentMethodComponent],
  template: `
    @let saved = item().payment;
    <details>
      <summary>{{ 'packages.payoneer.packageTitle' | t }}: {{ 'packages.payoneer.is.' + (saved?.stale ? 'hotmart' : saved?.method ?? 'hotmart') | t }}</summary>
      <p>{{ 'packages.payoneer.packageHint' | t }}</p>
      @if (saved?.stale) { <p class="alert alert-warning" role="status">{{ 'packages.payoneer.stale' | t:{ price: price() } }}</p> }
      <app-payment-method [key]="'package' + item().id" [heading]="'packages.payoneer.packageTitle' | t" [hideTitle]="true" [hint]="'packages.payoneer.packageLink' | t:{ price: price() }" [busy]="busy()" [(method)]="method" [(url)]="url" />
      <button type="button" class="btn btn-secondary" [disabled]="busy() || !ready() || !changed()" (click)="save()">{{ 'packages.payoneer.save' | t }}</button>
    </details>`,
  styles: [`
    :host { display: block; margin-bottom: 16px; }
    summary { min-height: 44px; padding: 10px 0; font-weight: 700; cursor: pointer; }
    p { margin: 0 0 12px; }
    .btn { margin-top: 16px; }
  `]
})
export class PackagePaymentComponent {
  private readonly api = inject(PackagesService);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  readonly item = input.required<CompleteTemplate>();
  readonly saved = output<PackageTemplate>();
  readonly method = signal<PaymentMethod>('hotmart');
  readonly url = signal('');
  readonly busy = signal(false);
  readonly ready = computed(() => paymentReady(this.method(), this.url()));
  readonly changed = computed(() => { const p = this.item().payment; return Boolean(p?.stale) || this.method() !== (p?.method ?? 'hotmart') || this.method() !== 'hotmart' && this.url().trim() !== p?.url; });
  readonly price = computed(() => shortMoney(this.i18n, this.item().current.priceAmount, this.item().current.currency));
  constructor() { effect(() => { const p = this.item().payment; untracked(() => { this.method.set(p?.method ?? 'hotmart'); this.url.set(p?.url ?? ''); }); }); }
  save() {
    if (this.busy() || !this.ready()) return;
    this.busy.set(true);
    this.api.packagePayment(this.item().id, { paymentMethod: this.method(), payoneerUrl: this.method() === 'hotmart' ? null : this.url().trim(), version: this.item().current.version }).subscribe({
      next: item => { this.busy.set(false); this.saved.emit(item); this.toast.success(this.i18n.t('packages.payoneer.saved')); },
      error: error => { this.busy.set(false); this.toast.error(this.api.error(error)); }
    });
  }
}
