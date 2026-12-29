import { Component, OnInit, inject, input, output, signal } from '@angular/core';
import { catchError, of } from 'rxjs';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { HotmartOffer, HotmartProduct, HotmartService } from '../../../../core/services/hotmart.service';

/** Lo elegido en la cuenta de Hotmart; null cuando se vuelve a escribir a mano. */
export interface ChosenOffer {
  productId: string;
  offerCode: string;
  price: { amount: number; currency: string } | null;
  url: string | null;
}

/** Producto y oferta leídos de la cuenta de Hotmart del docente. Sin API conectada no muestra nada. */
@Component({
  selector: 'app-hotmart-offer-picker',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (connected()) {
      <fieldset class="mb-3" data-testid="offer-picker">
        <legend class="small fw-semibold mb-1">{{ 'teacherManage.courseEdit.offerTitle' | t }}</legend>
        <p class="form-text mt-0 mb-2">{{ 'teacherManage.courseEdit.offerHelp' | t }}</p>
        @if (error()) { <p class="small text-danger mb-2" role="alert">{{ error() }}</p> }
        <label for="hotmartPickProduct" class="form-label">{{ 'teacherManage.courseEdit.offerProduct' | t }}</label>
        <select id="hotmartPickProduct" class="form-select mb-2" (change)="pickProduct($any($event.target).value)">
          <option value="" [selected]="!product()">{{ 'teacherManage.courseEdit.offerNone' | t }}</option>
          @for (item of products(); track item.id) {
            <option [value]="item.id" [selected]="item.id === product()">{{ item.name || item.id }} ({{ item.id }})</option>
          }
        </select>
        @if (product()) {
          <label for="hotmartPickOffer" class="form-label">{{ 'teacherManage.courseEdit.offer' | t }}</label>
          <select id="hotmartPickOffer" class="form-select" (change)="pickOffer($any($event.target).value)">
            <option value="" [selected]="!offer()">{{ 'teacherManage.courseEdit.offerChoose' | t }}</option>
            @for (item of offers(); track item.code) {
              <option [value]="item.code" [selected]="item.code === offer()">{{ label(item) }}</option>
            }
          </select>
          @if (loading()) {
            <p class="form-text" role="status">{{ 'teacherManage.courseEdit.offerLoading' | t }}</p>
          } @else if (!offers().length && !error()) {
            <p class="form-text">{{ 'teacherManage.courseEdit.offerEmpty' | t }}</p>
          }
        }
      </fieldset>
    }
  `
})
export class HotmartOfferPickerComponent implements OnInit {
  private readonly api = inject(HotmartService);
  private readonly i18n = inject(I18nService);
  readonly productId = input('');
  readonly offerCode = input('');
  readonly chosen = output<ChosenOffer | null>();
  readonly connected = signal(false);
  readonly products = signal<HotmartProduct[]>([]);
  readonly offers = signal<HotmartOffer[]>([]);
  readonly product = signal('');
  readonly offer = signal('');
  readonly loading = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    this.api.apiStatus().pipe(catchError(() => of({ connected: false }))).subscribe(({ connected }) => {
      if (!connected) return;
      this.connected.set(true);
      this.api.products().subscribe({
        next: products => {
          this.products.set(products);
          // Un producto escrito a mano que también está en la cuenta se muestra ya elegido.
          if (products.some(item => item.id === this.productId())) {
            this.product.set(this.productId());
            this.offer.set(this.offerCode());
            this.loadOffers(this.productId());
          }
        },
        error: failure => this.fail(failure)
      });
    });
  }

  label(offer: HotmartOffer): string {
    const price = offer.price ? this.i18n.formatMoney(offer.price.amount, offer.price.currency) : '';
    return [offer.name || offer.code, price].filter(Boolean).join(' · ');
  }

  pickProduct(id: string): void {
    this.product.set(id);
    this.offer.set('');
    this.offers.set([]);
    this.error.set('');
    this.chosen.emit(null);
    if (id) this.loadOffers(id);
  }

  pickOffer(code: string): void {
    this.offer.set(code);
    const found = this.offers().find(item => item.code === code);
    this.chosen.emit(found ? { productId: this.product(), offerCode: found.code, price: found.price, url: found.url } : null);
  }

  private loadOffers(id: string): void {
    this.loading.set(true);
    this.api.offers(id).subscribe({
      next: offers => { if (this.product() === id) { this.offers.set(offers); this.loading.set(false); } },
      error: failure => { this.loading.set(false); this.fail(failure); }
    });
  }

  private fail(failure: unknown): void {
    this.error.set(this.i18n.errorMessage(failure, 'errors.hotmart_api_unavailable'));
  }
}
