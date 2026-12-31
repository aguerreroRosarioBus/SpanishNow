import { Component, computed, input, model } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { PaymentMethod } from './packages.model';
import { isPayoneerLink } from './payoneer.i18n';

/** Con Payoneer de por medio, el link es obligatorio. */
export const paymentReady = (method: PaymentMethod, url: string) => method === 'hotmart' || isPayoneerLink(url);

/** La docente elige cómo se paga: Hotmart, Payoneer o que decida el alumno. Pide el link si entra Payoneer. */
@Component({
  selector: 'app-payment-method',
  imports: [FormsModule, TranslatePipe],
  template: `
    <fieldset>
      <legend [class.visually-hidden]="hideTitle()">{{ heading() }}</legend>
      <div class="options">
        @for (option of options; track option) {
          <label [class.is-chosen]="method() === option">
            <input type="radio" [name]="key() + 'Method'" [value]="option" [checked]="method() === option" [disabled]="busy()" (change)="method.set(option)">
            <span><strong>{{ 'packages.payoneer.option.' + option | t }}</strong><small>{{ 'packages.payoneer.option.' + option + 'Text' | t }}</small></span>
          </label>
        }
      </div>
    </fieldset>
    @if (method() !== 'hotmart') {
      <div class="link">
        <label class="form-label" [for]="key() + 'Link'">{{ 'packages.payoneer.input' | t }}</label>
        <input class="form-control" type="url" required maxlength="500" placeholder="https://" autocomplete="off" [id]="key() + 'Link'" [attr.aria-describedby]="key() + 'Hint'"
          [disabled]="busy()" [ngModel]="url()" (ngModelChange)="url.set($event)" [ngModelOptions]="{ standalone: true }" [attr.aria-invalid]="bad()">
        <small [id]="key() + 'Hint'" [class.text-danger]="bad()">{{ bad() ? ('packages.payoneer.bad' | t) : hint() }}</small>
      </div>
    }`,
  styles: [`
    :host { display: block; container-type: inline-size; }
    fieldset { margin: 0; padding: 0; border: 0; }
    legend { margin: 0 0 16px; font: 600 1.25rem/1.3 var(--font-heading); }
    .options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
    @container (max-width: 520px) { .options { grid-template-columns: 1fr; } }
    .options label { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; padding: 12px 14px; border: 1px solid var(--color-card-border); border-radius: 12px; background: #fff; cursor: pointer; }
    .options input { width: 20px; height: 20px; margin: 2px 0 0; accent-color: var(--color-ink); }
    .options .is-chosen { border-color: var(--color-ink); background: var(--color-warning-soft); }
    strong { display: block; }
    small { display: block; color: var(--color-text-light); }
    .link { margin-top: 16px; small { margin-top: 8px; } }
  `]
})
export class PaymentMethodComponent {
  readonly options: PaymentMethod[] = ['hotmart', 'payoneer', 'both'];
  /** Distingue los campos cuando hay varios en la misma página. */
  readonly key = input.required<string>();
  readonly heading = input.required<string>();
  readonly hint = input.required<string>();
  readonly hideTitle = input(false);
  readonly busy = input(false);
  readonly method = model.required<PaymentMethod>();
  readonly url = model.required<string>();
  readonly bad = computed(() => Boolean(this.url().trim()) && !isPayoneerLink(this.url()));
}
