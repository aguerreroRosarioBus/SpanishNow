import { Component, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { ClassSale } from './packages.model';
import { packageTitle, shortMoney } from './package-text';
import { isPayoneerLink } from './payoneer.i18n';
import { PackagesService } from './packages.service';
import { TeacherPhotoComponent } from './teacher-photo.component';

/** Pagos de Payoneer que esperan algo de la docente: mandar el link o decir si llegó el dinero. */
@Component({
  selector: 'app-payoneer-sales',
  imports: [FormsModule, TranslatePipe, ConfirmDialogComponent, TeacherPhotoComponent],
  template: `
    @if (sales().length) {
      <section class="waiting" aria-labelledby="payoneerWaiting">
        <h2 id="payoneerWaiting">{{ 'packages.payoneer.waiting' | t }}</h2>
        <ul>
          @for (sale of sales(); track sale.id) {
            <li [attr.data-testid]="'payoneer-' + sale.id">
              <div class="head">
                <app-teacher-photo [name]="sale.buyerName || '·'" [size]="46" />
                <div class="who"><strong>{{ sale.buyerName }}</strong><p>{{ title(i18n, sale) }}</p></div>
                <strong class="amount">{{ money(sale) }}</strong>
              </div>
              <p role="status">{{ (sale.buyerReportedAt ? 'packages.payoneer.says' : sale.payoneerUrl ? 'packages.payoneer.sent' : 'packages.payoneer.needLink') | t:{ amount: money(sale) } }}</p>
              @if (!sale.payoneerUrl || editing() === sale.id) {
                <form (ngSubmit)="sendLink(sale)" novalidate>
                  <label class="form-label" [for]="'payoneerLink' + sale.id">{{ 'packages.payoneer.input' | t }}</label>
                  <input class="form-control" type="url" name="url" maxlength="500" placeholder="https://" autocomplete="off" [id]="'payoneerLink' + sale.id"
                    [ngModel]="links()[sale.id]" (ngModelChange)="setLink(sale.id, $event)" [attr.aria-invalid]="bad(sale.id)" [attr.aria-describedby]="bad(sale.id) ? 'payoneerBad' + sale.id : null">
                  @if (bad(sale.id)) { <small class="text-danger" [id]="'payoneerBad' + sale.id">{{ 'packages.payoneer.bad' | t }}</small> }
                  <button type="submit" class="btn btn-primary" [disabled]="busy() || !ok(links()[sale.id])">{{ 'packages.payoneer.send' | t }}</button>
                </form>
              }
              @if (sale.payoneerUrl) {
                <div class="buttons">
                  <button type="button" class="btn" [class.btn-primary]="sale.buyerReportedAt" [class.btn-secondary]="!sale.buyerReportedAt" [disabled]="busy()" (click)="ask.set({ sale, received: true })">{{ 'packages.payoneer.received' | t }}</button>
                  @if (sale.buyerReportedAt) {
                    <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="ask.set({ sale, received: false })">{{ 'packages.payoneer.notReceived' | t }}</button>
                  } @else if (editing() !== sale.id) {
                    <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="editing.set(sale.id)">{{ 'packages.payoneer.changeLink' | t }}</button>
                  }
                </div>
              }
            </li>
          }
        </ul>
      </section>
    }
    @let target = ask();
    <app-confirm-dialog type="warning" [show]="!!target"
      [title]="(target?.received === false ? 'packages.payoneer.notTitle' : 'packages.payoneer.confirmTitle') | t:params()"
      [message]="(target?.received === false ? 'packages.payoneer.notText' : 'packages.payoneer.confirmText') | t:params()"
      [confirmText]="(target?.received === false ? 'packages.payoneer.notReceived' : 'packages.payoneer.received') | t"
      (confirmed)="answer()" (cancelled)="ask.set(null)" />`,
  styles: [`
    :host { display: block; width: 100%; }
    :host:not(:has(.waiting)) { position: absolute; width: 0; } /* sin pagos por revisar no ocupa lugar en la grilla */
    p { margin: 0; }
    .waiting { padding: 24px 28px; border: 2px solid var(--color-amber); border-radius: var(--radius-lg); background: #fff; }
    h2 { margin: 0 0 8px; font-size: 1.25rem; }
    ul { margin: 0; padding: 0; list-style: none; }
    li { display: grid; gap: 12px; padding: 18px 0; }
    li + li { border-top: 1px solid var(--color-border); }
    li:last-child { padding-bottom: 0; }
    .head { display: grid; grid-template-columns: 46px minmax(0, 1fr) auto; gap: 16px; align-items: center; }
    .who { overflow-wrap: anywhere; p { color: var(--color-text-light); } }
    .amount { font: 600 1.125rem/1.4 var(--font-heading); }
    form { max-width: 560px; .btn { margin-top: 12px; } small { display: block; margin-top: 8px; } }
    .buttons { display: flex; flex-wrap: wrap; gap: 12px; }
    @media (max-width: 760px) { .waiting { padding: 20px 16px; } .btn { width: 100%; } }
  `]
})
export class PayoneerSalesComponent {
  readonly i18n = inject(I18nService);
  private readonly api = inject(PackagesService);
  private readonly toast = inject(ToastService);
  readonly sales = input.required<ClassSale[]>();
  /** Algo cambió: hay que volver a leer las ventas. */
  readonly changed = output<void>();
  readonly busy = signal(false);
  readonly editing = signal<number | null>(null);
  readonly links = signal<Record<number, string>>({});
  readonly ask = signal<{ sale: ClassSale; received: boolean } | null>(null);
  readonly title = packageTitle;
  readonly ok = (value?: string) => isPayoneerLink(value ?? '');
  money(sale: ClassSale) { return shortMoney(this.i18n, sale.amount, sale.currency); }
  params() { const sale = this.ask()?.sale; return { amount: sale ? this.money(sale) : '', name: sale?.buyerName ?? '' }; }
  setLink(id: number, value: string) { this.links.update(all => ({ ...all, [id]: value })); }
  bad(id: number) { return Boolean(this.links()[id]?.trim()) && !this.ok(this.links()[id]); }
  sendLink(sale: ClassSale) {
    const url = this.links()[sale.id]?.trim();
    if (this.ok(url)) this.run(this.api.payoneerLink(sale.id, url), 'packages.payoneer.linkSent');
  }
  answer() {
    const target = this.ask();
    this.ask.set(null);
    if (target) this.run(target.received ? this.api.payoneerConfirm(target.sale.id) : this.api.payoneerNotReceived(target.sale.id), target.received ? 'packages.payoneer.confirmed' : 'packages.payoneer.notDone');
  }
  private run(request: Observable<unknown>, message: string) {
    if (this.busy()) return;
    this.busy.set(true);
    request.subscribe({
      next: () => { this.busy.set(false); this.editing.set(null); this.toast.success(this.i18n.t(message)); this.changed.emit(); },
      // También se vuelve a leer: el pago pudo cambiar en otra pestaña.
      error: error => { this.busy.set(false); this.toast.error(this.api.error(error)); this.changed.emit(); }
    });
  }
}
