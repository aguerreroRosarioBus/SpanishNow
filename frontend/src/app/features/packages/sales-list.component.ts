import { Component, computed, inject, input, output } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { presentInstant } from '../../core/time/class-time';
import { ChatFormat } from '../chat/chat-format';
import { ClassSale, SalesSummary } from './packages.model';
import { packageTitle, shortMoney } from './package-text';
import { TeacherPhotoComponent } from './teacher-photo.component';

/** Ventas de paquetes: el total primero y después cada pago con quién, cuándo, cuánto y en qué está. */
@Component({
  selector: 'app-sales-list',
  imports: [TranslatePipe, TeacherPhotoComponent],
  template: `
    @if (summary(); as s) {
      <dl class="totals">
        <div class="wide"><dd>{{ total() }}</dd><dt>{{ 'packages.shop.sold' | t }}</dt></div>
        <div><dd>{{ s.paid }}</dd><dt>{{ 'packages.shop.confirmed' | t:{count:s.paid} }}</dt></div>
        <div><dd>{{ s.pending }}</dd><dt>{{ 'packages.shop.pending' | t:{count:s.pending} }}</dt></div>
      </dl>
    }
    <ul class="sales">
      @for (sale of sales(); track sale.id) {
        <li>
          <app-teacher-photo [name]="sale.buyerName || '·'" [size]="46" />
          <div class="who"><strong>{{ sale.buyerName }}</strong><p>{{ day(sale.createdAt) }}</p></div>
          <p class="what">{{ title(i18n, sale) }}@if (sale.provider === 'payoneer') { · Payoneer }
            @if (sale.canConfirm && sale.status === 'failed') { <button type="button" class="btn btn-secondary btn-sm late" (click)="received.emit(sale)">{{ 'packages.payoneer.received' | t }}</button> }</p>
          <strong class="amount">{{ money(sale.amount, sale.currency) }}</strong>
          <span class="tag" [attr.data-status]="sale.status">{{ ('packages.admin.orderStatus.' + sale.status) | t }}</span>
        </li>
      }
    </ul>`,
  styles: [`
    :host { display: grid; gap: 16px; }
    p, dl, dd { margin: 0; }
    .totals { display: grid; grid-template-columns: 1.4fr 1fr 1fr; gap: 20px; padding: 24px 28px; border-radius: var(--radius-lg); background: var(--color-highlight); }
    .totals div { display: grid; align-content: start; }
    .totals dd { font: 600 2rem/1.15 var(--font-heading); overflow-wrap: anywhere; }
    .totals dt { font-weight: 400; }
    .sales { margin: 0; padding: 6px 28px; list-style: none; border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); background: #fff; }
    li { display: grid; grid-template-columns: 46px minmax(0, 1.2fr) minmax(0, 1.2fr) 120px 130px; gap: 4px 16px; align-items: center; padding: 15px 0; }
    li + li { border-top: 1px solid var(--color-border); }
    .who p { color: var(--color-text-light); }
    .who, .what { overflow-wrap: anywhere; }
    .late { display: block; margin-top: 8px; }
    .amount { font: 600 1.125rem/1.4 var(--font-heading); text-align: right; }
    .tag { justify-self: end; padding: 3px 10px; border-radius: 8px; background: var(--color-bg-dark); font-size: .9375rem; font-weight: 700; }
    .tag[data-status=paid] { background: var(--color-success-soft); color: var(--color-success-text); }
    .tag[data-status=pending] { background: var(--color-warning-soft); color: #6b4a00; }
    .tag[data-status=paid_needs_review] { background: var(--color-danger-soft); color: var(--color-danger); }
    @media (max-width: 760px) {
      .totals { grid-template-columns: 1fr 1fr; padding: 20px; .wide { grid-column: 1 / -1; } }
      .sales { padding: 4px 16px; }
      li { grid-template-columns: 46px minmax(0, 1fr) auto; }
      app-teacher-photo { grid-row: 1 / 3; }
      .amount { grid-column: 3; grid-row: 1; }
      .what { grid-column: 2; grid-row: 2; }
      .tag { grid-column: 3; grid-row: 2; }
    }
  `]
})
export class SalesListComponent {
  readonly i18n = inject(I18nService);
  private readonly fmt = inject(ChatFormat);
  readonly title = packageTitle;
  readonly sales = input.required<ClassSale[]>();
  /** Llegó el dinero de un pago de Payoneer que ya se había cerrado. */
  readonly received = output<ClassSale>();
  readonly summary = input<SalesSummary | null>(null);
  /** Cada moneda por separado: nunca se suman entre sí. */
  readonly total = computed(() => this.summary()?.totals.map(t => this.money(t.amount, t.currency)).join(' + ') || '0');
  money(amount: number, currency: string) { return shortMoney(this.i18n, amount, currency); }
  day(value: string) { try { return presentInstant(value, this.fmt.timeZone(), this.i18n.locale()).day; } catch { return ''; } }
}
