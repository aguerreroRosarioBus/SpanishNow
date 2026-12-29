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

const STATUSES = ['ACTIVE', 'DRAFT', 'IN_REVIEW', 'PAUSED', 'NOT_APPROVED', 'CHANGES_PENDING_ON_PRODUCT'];

/** Producto y oferta leídos de la cuenta de Hotmart del docente. Sin API conectada no muestra nada. */
@Component({
  selector: 'app-hotmart-offer-picker',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    @if (connected()) {
      <div class="mb-3" data-testid="offer-picker">
        <div class="d-flex flex-wrap align-items-end gap-2 mb-2">
          <div class="flex-grow-1">
            <label for="hotmartPickProduct" class="form-label">{{ 'teacherManage.courseEdit.offerProduct' | t }}</label>
            <select id="hotmartPickProduct" class="form-select" (change)="pickProduct($any($event.target).value)">
              <option value="" [selected]="!product()">{{ 'teacherManage.courseEdit.offerChooseProduct' | t }}</option>
              @for (item of products(); track item.id) {
                <option [value]="item.id" [selected]="item.id === product()">{{ item.name || item.id }} ({{ item.id }})</option>
              }
            </select>
          </div>
          <button type="button" class="btn btn-outline-secondary" data-testid="refresh-products" [disabled]="refreshing()" (click)="refresh()">
            {{ (refreshing() ? 'teacherManage.courseEdit.offerLoading' : 'teacherManage.courseEdit.offerRefresh') | t }}
          </button>
        </div>
        @if (error()) { <p class="small text-danger mb-2" role="alert">{{ error() }}</p> }
        @if (loaded() && !products().length && !error()) {
          <p class="notice" data-testid="no-products">{{ 'teacherManage.courseEdit.offerNoProducts' | t }}</p>
        }
        @if (selected(); as item) {
          @if (item.status) {
            <p class="small mb-2" role="status" data-testid="product-status" [class.text-danger]="!item.active">{{ statusKey(item) | t }}</p>
          }
        }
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
      </div>
    }
  `
})
export class HotmartOfferPickerComponent implements OnInit {
  private readonly api = inject(HotmartService);
  private readonly i18n = inject(I18nService);
  readonly productId = input('');
  readonly offerCode = input('');
  readonly chosen = output<ChosenOffer | null>();
  /** Si hay conexión con la API: sin ella los datos se escriben a mano. */
  readonly connection = output<boolean>();
  /** El producto elegido, con su estado en Hotmart; null si no hay ninguno. */
  readonly productChange = output<HotmartProduct | null>();
  readonly connected = signal(false);
  readonly products = signal<HotmartProduct[]>([]);
  readonly offers = signal<HotmartOffer[]>([]);
  readonly product = signal('');
  readonly offer = signal('');
  readonly loading = signal(false);
  readonly loaded = signal(false);
  readonly refreshing = signal(false);
  readonly error = signal('');

  ngOnInit(): void {
    this.api.apiStatus().pipe(catchError(() => of({ connected: false }))).subscribe(({ connected }) => {
      this.connection.emit(connected);
      if (!connected) return;
      this.connected.set(true);
      this.loadProducts(this.productId(), this.offerCode());
    });
  }

  selected(): HotmartProduct | null {
    return this.products().find(item => item.id === this.product()) ?? null;
  }

  statusKey(item: HotmartProduct): string {
    return 'teacherManage.courseEdit.productStatus.' + (STATUSES.includes(item.status ?? '') ? item.status : 'OTHER');
  }

  /** «Actualizar lista»: lo recién creado en Hotmart aparece sin cerrar el editor. */
  refresh(): void {
    this.error.set('');
    this.loadProducts(this.product() || this.productId(), this.offer() || this.offerCode());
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
    this.productChange.emit(this.selected());
    this.chosen.emit(null);
    if (id) this.loadOffers(id, true);
  }

  pickOffer(code: string): void {
    this.offer.set(code);
    const found = this.offers().find(item => item.code === code);
    this.chosen.emit(found ? { productId: this.product(), offerCode: found.code, price: found.price, url: found.url } : null);
  }

  private loadProducts(productId: string, offerCode: string): void {
    this.refreshing.set(true);
    this.api.products().subscribe({
      next: products => {
        this.refreshing.set(false);
        this.loaded.set(true);
        this.products.set(products);
        // Un producto escrito a mano que también está en la cuenta se muestra ya elegido.
        if (products.some(item => item.id === productId)) {
          this.product.set(productId);
          this.offer.set(offerCode);
          this.productChange.emit(this.selected());
          this.loadOffers(productId);
        }
      },
      error: failure => { this.refreshing.set(false); this.fail(failure); }
    });
  }

  /** `autoPick`: la docente acaba de elegir el producto. Al abrir o actualizar no se le cambia el precio por su cuenta. */
  private loadOffers(id: string, autoPick = false): void {
    this.loading.set(true);
    this.api.offers(id).subscribe({
      next: offers => {
        if (this.product() !== id) return;
        this.offers.set(offers);
        this.loading.set(false);
        // Con una sola oferta no hay nada que elegir.
        if (autoPick && !this.offer() && offers.length === 1) this.pickOffer(offers[0].code);
      },
      error: failure => { this.loading.set(false); this.fail(failure); }
    });
  }

  private fail(failure: unknown): void {
    this.error.set(this.i18n.errorMessage(failure, 'errors.hotmart_api_unavailable'));
  }
}
