import { Component, computed, inject, input, output, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { presentInstant } from '../../core/time/class-time';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { ChatFormat } from '../chat/chat-format';
import { ClassOffer } from './packages.model';
import { firstName, packageTitle, shortMoney } from './package-text';
import { TeacherPhotoComponent } from './teacher-photo.component';

interface Step { state: 'done' | 'now' | 'next' | 'stopped'; icon: string; title: string; text: string; }

/** La oferta vista por quien la envió: para quién es, en qué está y qué puede hacer. Las condiciones llegan como contenido. */
@Component({
  selector: 'app-offer-tracking',
  imports: [FormsModule, RouterLink, TranslatePipe, IconComponent, TeacherPhotoComponent],
  template: `
    @let o = offer();
    <header class="head">
      <app-teacher-photo class="face" [name]="o.buyerName || '·'" [size]="72" />
      <div class="who">
        <h1>{{ (o.buyerName ? 'packages.track.for' : 'packages.track.sentOffer') | t:{name:o.buyerName || ''} }}</h1>
        <p>{{ title() }}</p>
      </div>
      <div class="price"><strong>{{ price() }}</strong><span>{{ 'packages.ui.onePayment' | t }}@if (open()) { · {{ 'packages.payoneer.is.' + (o.paymentMethod ?? 'hotmart') | t }} }</span></div>
    </header>
    <section class="card">
      <ol class="steps">
        @for (step of steps(); track step.title) {
          <li [attr.data-state]="step.state">
            <span class="mark"><app-icon [name]="step.icon" [size]="22" /></span>
            <div><strong>{{ step.title }}</strong><p>{{ step.text }}</p></div>
          </li>
        }
      </ol>
      <div class="actions">
        <a class="btn btn-primary" [routerLink]="['/messages', o.conversationId]"><app-icon name="message-square" [size]="20" />{{ (o.buyerName ? 'packages.shop.write' : 'packages.offer.back') | t:{name:buyer()} }}</a>
        @if (open()) {
          <a class="btn btn-secondary" routerLink="/teacher/class-offers/new" [queryParams]="{conversationId:o.conversationId,replacesOfferId:o.id,cohortId:o.cohortId}">{{ 'packages.offer.replace' | t }}</a>
          <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="refresh.emit()"><app-icon name="rotate-cw" [size]="18" />{{ 'packages.offer.refresh' | t }}</button>
        } @else if (o.status === 'paid') {
          <a class="btn btn-secondary" routerLink="/teacher/class-purchases">{{ 'packages.track.sold' | t }}</a>
        } @else {
          <a class="btn btn-secondary" routerLink="/teacher/class-offers/new" [queryParams]="{conversationId:o.conversationId}">{{ 'packages.track.another' | t }}</a>
        }
      </div>
      <ng-content />
      @if (open()) {
        <details class="more" data-testid="cancel-offer">
          <summary>{{ 'packages.offer.cancel' | t }}</summary>
          <label for="cancelReason" class="form-label">{{ 'packages.offer.cancelReason' | t }}</label>
          <input id="cancelReason" class="form-control" maxlength="500" [ngModel]="reason()" (ngModelChange)="reason.set($event)">
          <button type="button" class="btn btn-outline-danger" [disabled]="busy() || !reason().trim()" (click)="cancelled.emit(reason().trim())">{{ 'packages.offer.cancel' | t }}</button>
        </details>
      }
    </section>`,
  styles: [`
    :host { display: grid; gap: 16px; }
    p, ol { margin: 0; }
    .head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 8px 20px; padding: 28px; border-radius: var(--radius-lg); background: var(--color-highlight); }
    .face { --color-highlight: #fff; }
    h1 { margin: 0; font-size: 1.875rem; line-height: 1.2; overflow-wrap: anywhere; }
    .who p { margin-top: 4px; font-size: 1.125rem; }
    .price { text-align: right; strong { display: block; font: 600 2.25rem/1.1 var(--font-heading); } }
    .card { padding: 28px; border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); background: #fff; }
    .steps { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 24px; margin: 0 0 28px; padding: 0; list-style: none; }
    li { position: relative; display: grid; gap: 12px; align-content: start; }
    li p { color: var(--color-text-light); }
    li + li::before { content: ''; position: absolute; top: 23px; left: calc(-100% + 24px); right: calc(100% + 0px); height: 2px; background: var(--color-card-border); }
    .mark { z-index: 1; display: grid; place-items: center; width: 48px; height: 48px; border: 2px solid var(--color-ink); border-radius: 50%; background: #fff; }
    [data-state=done] .mark { background: var(--color-ink); color: #fff; }
    [data-state=now] .mark { background: var(--color-amber); }
    [data-state=next] .mark { border: 2px dashed #94806f; color: var(--color-text-light); }
    [data-state=stopped] .mark { border-color: #94806f; background: var(--color-bg-dark); }
    .actions { display: flex; flex-wrap: wrap; gap: 12px; }
    .more { margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--color-border); summary { padding: 10px 0; font-weight: 700; cursor: pointer; } .btn { margin: 12px 0; } }
    @media (max-width: 760px) {
      .head { grid-template-columns: auto minmax(0, 1fr); padding: 20px 16px; }
      h1 { font-size: 1.5rem; }
      .price { grid-column: 1 / -1; text-align: left; }
      .card { padding: 20px 16px; }
      .steps { grid-auto-flow: row; gap: 0; }
      li { grid-template-columns: 48px minmax(0, 1fr); padding-bottom: 22px; }
      li + li::before { top: calc(-100% + 48px); right: auto; bottom: 100%; left: 23px; width: 2px; height: auto; }
      .actions .btn { width: 100%; }
    }
  `]
})
export class OfferTrackingComponent {
  private readonly i18n = inject(I18nService);
  private readonly fmt = inject(ChatFormat);
  readonly offer = input.required<ClassOffer>();
  readonly busy = input(false);
  readonly refresh = output<void>();
  readonly cancelled = output<string>();
  readonly reason = signal('');

  readonly title = computed(() => packageTitle(this.i18n, this.offer()));
  readonly price = computed(() => shortMoney(this.i18n, this.offer().amount, this.offer().currency));
  readonly buyer = computed(() => firstName(this.offer().buyerName));
  readonly open = computed(() => ['sent', 'checkout_pending'].includes(this.offer().status));
  readonly steps = computed<Step[]>(() => {
    const o = this.offer(), t = (key: string, params: Record<string, string | number> = {}) => this.i18n.t('packages.track.' + key, params);
    const sent: Step = { state: 'done', icon: 'check', title: t('sent'), text: this.moment(o.sentAt) };
    const classes = (state: Step['state']): Step => ({ state, icon: state === 'done' ? 'check' : 'package', title: t('classes', { count: o.sessionsCount }), text: t(state === 'done' ? 'classesDone' : 'classesNext') });
    if (o.status === 'paid') return [sent, { state: 'done', icon: 'check', title: t('paid'), text: t('paidText') }, classes('done')];
    if (this.open()) return [sent, { state: 'now', icon: 'clock', title: t(o.status === 'sent' ? 'waiting' : 'paying'), text: t('held', { when: this.moment(o.expiresAt) }) }, classes('next')];
    if (o.status === 'draft') return [];
    return [sent, { state: 'stopped', icon: 'x', title: t(o.status), text: o.status === 'expired' ? this.moment(o.expiresAt) : t(o.status + 'Text') }];
  });
  /** «7 ene 2027, 13:16 (UTC-03:00)»: el día y la hora llevan siempre su zona. */
  private moment(value: string): string {
    try { const m = presentInstant(value, this.fmt.timeZone(), this.i18n.locale()); return `${m.day}, ${m.time} (${m.offsetLabel})`; } catch { return ''; }
  }
}
