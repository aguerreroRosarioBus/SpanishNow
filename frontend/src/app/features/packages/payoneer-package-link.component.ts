import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ToastService } from '../../core/services/toast.service';
import { CompleteTemplate, PackageTemplate } from './packages.model';
import { shortMoney } from './package-text';
import { isPayoneerLink } from './payoneer.i18n';
import { PackagesService } from './packages.service';

/** Link fijo de Payoneer de un paquete: con él, el alumno paga sin esperar a que la docente le mande uno. */
@Component({
  selector: 'app-payoneer-package-link',
  imports: [FormsModule, TranslatePipe],
  template: `
    @let link = item().payoneer;
    <details>
      <summary>{{ 'packages.payoneer.fixed' | t }}</summary>
      <p [class.alert]="link?.stale" [class.alert-warning]="link?.stale" role="status">{{ (!link ? 'packages.payoneer.fixedNone' : link.stale ? 'packages.payoneer.fixedStale' : 'packages.payoneer.fixedReady') | t:{ price: price() } }}</p>
      <form (ngSubmit)="save()" novalidate>
        <label class="form-label" [for]="'payoneerFixed' + item().id">{{ 'packages.payoneer.input' | t }}</label>
        <input class="form-control" type="url" name="url" maxlength="500" placeholder="https://" autocomplete="off" [id]="'payoneerFixed' + item().id" [attr.aria-describedby]="'payoneerHint' + item().id"
          [ngModel]="url()" (ngModelChange)="url.set($event)" [attr.aria-invalid]="bad()">
        <small [id]="'payoneerHint' + item().id" [class.text-danger]="bad()">{{ (bad() ? 'packages.payoneer.bad' : 'packages.payoneer.fixedHint') | t:{ price: price() } }}</small>
        <div class="buttons">
          <button type="submit" class="btn btn-secondary" [disabled]="busy() || !valid() || (url().trim() === link?.url && !link?.stale)">{{ 'packages.payoneer.save' | t }}</button>
          @if (link) { <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="send(null)">{{ 'packages.payoneer.remove' | t }}</button> }
        </div>
      </form>
    </details>`,
  styles: [`
    :host { display: block; margin-bottom: 16px; }
    summary { min-height: 44px; padding: 10px 0; font-weight: 700; cursor: pointer; }
    p { margin: 0 0 12px; }
    small { display: block; margin-top: 8px; color: var(--color-text-light); }
    .buttons { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
  `]
})
export class PayoneerPackageLinkComponent {
  private readonly api = inject(PackagesService);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  readonly item = input.required<CompleteTemplate>();
  readonly changed = output<PackageTemplate>();
  readonly url = signal('');
  readonly busy = signal(false);
  readonly valid = computed(() => isPayoneerLink(this.url()));
  readonly bad = computed(() => Boolean(this.url().trim()) && !this.valid());
  readonly price = computed(() => shortMoney(this.i18n, this.item().current.priceAmount, this.item().current.currency));
  constructor() { effect(() => { const saved = this.item().payoneer?.url ?? ''; untracked(() => this.url.set(saved)); }); }
  save() { if (this.valid()) this.send(this.url().trim()); }
  send(url: string | null) {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.payoneerPackageLink(this.item().id, url, this.item().current.version).subscribe({
      next: item => { this.busy.set(false); this.changed.emit(item); this.toast.success(this.i18n.t(url ? 'packages.payoneer.saved' : 'packages.payoneer.removed')); },
      error: error => { this.busy.set(false); this.toast.error(this.api.error(error)); }
    });
  }
}
