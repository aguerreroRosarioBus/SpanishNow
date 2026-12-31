import { Component, computed, inject, input } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { ClassPurchase } from './packages.model';

type Balance = ClassPurchase['balance'];
export type ClassState = 'used' | 'reserved' | 'available' | 'expired' | 'refunded';

/** Una entrada por clase, en el orden en que se viven: usadas, reservadas, por agendar y las que ya no se pueden usar. */
export const classStates = (b: Balance): ClassState[] => ([['used', b.consumed], ['reserved', b.reserved], ['available', b.available], ['expired', b.expired], ['refunded', b.refunded]] as const)
  .flatMap(([state, count]) => Array<ClassState>(Math.max(0, count)).fill(state));

/** Porción de reloj que dura la clase: media vuelta para 30 minutos, casi entera para 50. */
export function dialSlice(minutes: number): { area: string; hands: string } {
  const part = Math.min(Math.max(minutes, 1), 59.9) / 60;
  const angle = part * 2 * Math.PI;
  const x = (30 + 24 * Math.sin(angle)).toFixed(2), y = (30 - 24 * Math.cos(angle)).toFixed(2);
  return { area: `M30 30V6A24 24 0 ${part > .5 ? 1 : 0} 1 ${x} ${y}Z`, hands: `M30 6V30L${x} ${y}` };
}

/** Un reloj por clase del paquete: se ve cuántas hay, cuánto dura cada una y en qué está. */
@Component({
  selector: 'app-class-dials',
  template: `<ul [class.many]="states().length > 6">@for (state of states(); track $index) {
    <li [attr.data-state]="state">
      <svg viewBox="0 0 60 60" aria-hidden="true" focusable="false">
        <circle cx="30" cy="30" r="27" />
        @switch (state) {
          @case ('used') { <path class="mark" d="m20 31 7 7 14-15" /> }
          @case ('expired') { <path class="mark" d="M20 30h20" /> }
          @case ('refunded') { <path class="mark" d="M41 34H21m7-8-8 8 8 8" /> }
          @default { <path class="slice" [attr.d]="slice().area" /><path [attr.d]="slice().hands" /> }
        }
      </svg>
      <span>{{ i18n.t('packages.shop.dial.' + state) }}</span>
    </li>
  }</ul>`,
  styles: [`
    ul { display: flex; flex-wrap: wrap; gap: 18px 26px; margin: 0; padding: 0; list-style: none; }
    li { display: grid; justify-items: center; gap: 8px; min-width: 84px; font-size: .9375rem; line-height: 1.25; text-align: center; color: var(--color-text-light); }
    svg { width: 96px; height: 96px; fill: none; stroke: var(--color-ink); stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
    circle { fill: #fff; }
    .slice { fill: var(--color-amber); stroke: none; }
    [data-state=reserved] { circle { stroke-dasharray: 5 4; } .slice { fill: var(--color-highlight); } }
    [data-state=used], [data-state=expired], [data-state=refunded] { circle { fill: #efe4d8; stroke: var(--color-field-border); } }
    .mark { stroke: var(--color-text-light); stroke-width: 4; }
    .many svg { width: 64px; height: 64px; }
    @media (max-width: 600px) { ul { gap: 14px 8px; } li { min-width: 72px; font-size: .875rem; } svg { width: 62px; height: 62px; } }
  `]
})
export class ClassDialsComponent {
  readonly i18n = inject(I18nService);
  readonly balance = input.required<Balance>();
  readonly minutes = input.required<number>();
  readonly states = computed(() => classStates(this.balance()));
  readonly slice = computed(() => dialSlice(this.minutes()));
}
