import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { Component, OnDestroy, computed, inject, signal, viewChild } from '@angular/core';
import { AbstractControl, FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { CourseService } from '../../../../core/services/course.service';
import { CouponService } from '../../../../core/services/coupon.service';
import { Course } from '../../../../core/models/course.model';
import { Coupon } from '../../../../core/models/sales.model';
import { ToastService } from '../../../../core/services/toast.service';
import { CourseManageStore } from '../course-manage.store';
import { VideoEmbedComponent } from '../../../../shared/components/video-embed/video-embed.component';
import { ImageSearchComponent } from '../../../../shared/components/image-search/image-search.component';
import { imageFileErrorKey, IMAGE_ACCEPT } from '../../lesson-composer/image-file';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { TeacherHotmartConnectionComponent } from './teacher-hotmart-connection.component';
import { HotmartGuideImageComponent } from './hotmart-guide-image.component';
import { HotmartCourseSetupComponent } from './hotmart-course-setup.component';
import { HotmartProduct } from '../../../../core/services/hotmart.service';
import { ChosenOffer, HotmartOfferPickerComponent } from './hotmart-offer-picker.component';
import { currencyDigits } from '../../../../shared/utils/money-input';
import { toastFrom } from '../../../../core/services/toast.service';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { ExpectationsEditorComponent } from '../../../legal/expectations-editor/expectations-editor.component';

type Section = 'info' | 'sale' | 'publish';

/** Lo que el servidor puede responder que falta para publicar (`params.missing`). */
const SERVER_MISSING: readonly unknown[] = ['hotmart_product', 'hotmart_link', 'hotmart_connection', 'hotmart_active', 'hotmart_paused'];

/** El editor del curso, en tres partes: información, venta (precio, cobro y expectativas) y publicación. */
@Component({
  selector: 'app-course-edit-modal',
  standalone: true,
  imports: [ModalFocusDirective, ReactiveFormsModule, VideoEmbedComponent, ImageSearchComponent, TranslatePipe, TeacherHotmartConnectionComponent, HotmartGuideImageComponent, HotmartOfferPickerComponent, HotmartCourseSetupComponent, ExpectationsEditorComponent],
  templateUrl: './course-edit-modal.component.html'
})
export class CourseEditModalComponent implements OnDestroy {
  protected store = inject(CourseManageStore);
  private courseService = inject(CourseService);
  private couponService = inject(CouponService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);
  private router = inject(Router);

  readonly sections: readonly Section[] = ['info', 'sale', 'publish'];
  readonly levels = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
  readonly section = signal<Section>('info');
  /** Las expectativas se cargan la primera vez que se abre «Venta» y después se conserva lo escrito. */
  readonly saleVisited = signal(false);
  readonly expectationsOpen = signal(false);
  private readonly expectations = viewChild(ExpectationsEditorComponent);

  show(section: Section): void {
    this.section.set(section);
    if (section === 'sale') this.saleVisited.set(true);
  }

  /** «Gratis» o «De pago». */
  readonly paid = signal(false);
  /** null hasta saber si la cuenta de Hotmart está conectada con la API. */
  readonly apiConnected = signal<boolean | null>(null);
  readonly manualOpen = signal(false);
  /** Hotmart no informó el enlace de la oferta elegida: hay que pegarlo. */
  readonly needsLink = signal(false);
  readonly product = signal<HotmartProduct | null>(null);
  private paidBefore: { price: number; offer: string } | null = null;

  isFree(): boolean { return !this.paid(); }

  setPaid(paid: boolean): void {
    if (paid === this.paid()) return;
    this.paid.set(paid);
    if (!paid) {
      this.paidBefore = { price: Number(this.form.getRawValue().price) || 0, offer: this.offerCode() };
      this.lockPrice('');
      this.form.controls.price.setValue(0);
    } else if (this.paidBefore) {
      this.form.controls.price.setValue(this.paidBefore.price);
      this.lockPrice(this.paidBefore.offer);
    }
  }

  /** ID y enlace escritos a mano: sin la API, si la docente lo pide, o en un curso que ya se cargó así. */
  manual(): boolean {
    const course = this.store.course();
    return this.apiConnected() === false || this.manualOpen() || Boolean(course?.hotmartCheckoutUrl && !course.hotmartOfferCode);
  }

  priceLabel(): string {
    const { price, currency } = this.form.getRawValue();
    const code = currency || 'usd';
    return this.i18n.formatMoney(Math.round((Number(price) || 0) * 10 ** currencyDigits(code)), code.toUpperCase());
  }

  pickProduct(product: HotmartProduct | null): void {
    this.product.set(product);
    const control = this.form.controls.hotmartProductId;
    if (!product || control.value === product.id) return;
    control.setValue(product.id);
    // El precio y el enlace que había eran del producto anterior.
    this.form.controls.price.setValue(0);
    this.form.controls.hotmartCheckoutUrl.setValue('');
    this.needsLink.set(false);
  }

  /** Paso 3: lo que está listo y lo que falta para vender. */
  checklist(): { key: string; done: boolean }[] {
    const value = this.form.getRawValue();
    const link = Boolean(value.hotmartCheckoutUrl?.trim()) && this.form.controls.hotmartCheckoutUrl.valid;
    const product = this.product();
    return [
      { key: 'product', done: Boolean(value.hotmartProductId?.trim()) && (Number(value.price) || 0) > 0 },
      { key: 'link', done: link },
      ...(product ? [{ key: product.status === 'PAUSED' ? 'resumed' : 'approved', done: product.active !== false }] : []),
      ...(value.hotmartOwnAccount ? [{ key: 'notices', done: Boolean(this.hotmartConnection()?.verified()) }] : [])
    ];
  }

  /** Lo que impide publicar (lo mismo que comprueba el servidor), con la parte donde se arregla. */
  blockers(): { key: string; section: Section }[] {
    const value = this.form.getRawValue();
    const list: { key: string; section: Section }[] = [];
    if (this.form.controls.title.invalid) list.push({ key: 'title', section: 'info' });
    if (this.isFree()) return list;
    const url = value.hotmartCheckoutUrl?.trim();
    const noPrice = !(Number(value.price) > 0);
    if (!url && this.store.course()?.platformPayments) return noPrice ? [...list, { key: 'price', section: 'sale' }] : list;
    if (!value.hotmartProductId?.trim()) list.push({ key: 'hotmart_product', section: 'sale' });
    if (!url) list.push({ key: 'hotmart_link', section: 'sale' });
    if (value.hotmartOwnAccount && !this.hotmartConnection()?.verified()) list.push({ key: 'hotmart_connection', section: 'sale' });
    if (noPrice && !list.some(item => item.key === 'hotmart_product')) list.push({ key: 'price', section: 'sale' });
    const product = this.product();
    if (product?.active === false && product.id === value.hotmartProductId) {
      list.push({ key: product.status === 'PAUSED' ? 'hotmart_paused' : 'hotmart_active', section: 'sale' });
    }
    return list;
  }

  /** No impide publicar, pero la página del curso queda floja sin esto. */
  suggestions(): string[] {
    const list: string[] = [];
    if (!this.store.units().some(unit => unit.stories?.some(story => story.lessonStatus === 'published'))) list.push('lesson');
    if (!this.form.controls.description.value?.trim()) list.push('description');
    if (!this.coverPreview()) list.push('cover');
    return list;
  }

  /** `label` es una clave I18N. */
  currencies = [
    { code: 'usd', label: 'teacherManage.courseEdit.currencyUsd' },
    { code: 'eur', label: 'teacherManage.courseEdit.currencyEur' },
    { code: 'gbp', label: 'teacherManage.courseEdit.currencyGbp' },
    { code: 'ars', label: 'teacherManage.courseEdit.currencyArs' }
  ];

  form = inject(FormBuilder).group({
    title: ['', [Validators.required, Validators.minLength(3)]],
    level: ['A1'],
    description: [''],
    price: [0, [Validators.required, Validators.min(0)]],
    currency: ['usd'],
    slug: ['', [Validators.pattern(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)]],
    isPublished: [false],
    salesDescription: [''],
    introVideoUrl: [''],
    nextCourseId: [null as number | null],
    nextCourseCouponId: [null as number | null],
    hotmartProductId: ['', [Validators.maxLength(40), Validators.pattern(/^\s*[A-Za-z0-9-]*\s*$/)]],
    hotmartCheckoutUrl: ['', [Validators.maxLength(500), (control: AbstractControl<string>) => {
      const raw = control.value?.trim();
      if (!raw) return null;
      try {
        const url = new URL(raw);
        return url.protocol === 'https:' && ['pay.hotmart.com', 'go.hotmart.com'].includes(url.hostname)
          ? null : { hotmartUrl: true };
      } catch {
        return { hotmartUrl: true };
      }
    }]],
    // Ya no se elige en pantalla: un curso que venía cobrando con la cuenta compartida la conserva.
    hotmartOwnAccount: [true]
  }, { validators: group => group.value.hotmartCheckoutUrl?.trim() && !group.value.hotmartProductId?.trim()
    ? { hotmartProductMissing: true } : null });
  readonly hotmartConnection = viewChild(TeacherHotmartConnectionComponent);
  /** Otros cursos del docente (candidatos a «curso siguiente») y sus cupones activos. */
  otherCourses = signal<Course[]>([]);
  private coupons = signal<Coupon[]>([]);
  private selectedNext = signal<number | null>(null);
  /** Cupones activos que sirven para el curso siguiente elegido (los de ese curso o los de todos). */
  offerCoupons = computed(() => this.coupons().filter(c => c.active && (c.courseId == null || c.courseId === this.selectedNext())));
  /** Oferta de Hotmart elegida: mientras esté, precio y moneda no se escriben a mano. */
  offerCode = signal('');
  imageFile: File | null = null;
  imagePreview = signal<string | null>(null);
  readonly imageAccept = IMAGE_ACCEPT;

  ngOnDestroy(): void { this.selectImage(null); }

  selectImage(file: File | null): void {
    if (file) {
      const invalid = imageFileErrorKey(file);
      if (invalid) { this.toast.warning(this.i18n.t(invalid)); return; }
    }
    const previous = this.imagePreview();
    if (previous) URL.revokeObjectURL(previous);
    this.imageFile = file;
    this.imagePreview.set(file ? URL.createObjectURL(file) : null);
  }

  onImageFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) this.selectImage(file);
  }

  coverPreview(): string | null { return this.imagePreview() || this.store.course()?.imageUrl || null; }

  readonly isSaving = signal(false);
  /** Error de guardado crudo: se traduce al leer, por código, con el idioma vigente. */
  private saveError = signal<{ error: unknown } | null>(null);
  errorMessage = computed(() => {
    const failure = this.saveError();
    if (!failure) return '';
    // El servidor dice qué falta para publicar: se nombra eso, con las mismas palabras que la pestaña «Publicación».
    const refused = (failure.error as { error?: { code?: string; params?: { missing?: unknown } } } | null)?.error;
    const missing = refused?.code === 'course_sales_not_ready' && Array.isArray(refused.params?.missing)
      ? refused.params.missing.filter(key => SERVER_MISSING.includes(key)) : [];
    if (missing.length) {
      return `${this.i18n.t('teacherManage.courseEdit.blockersTitle')} ${missing.map(key => this.i18n.t(`teacherManage.courseEdit.missing.${key}`)).join('; ')}.`;
    }
    return this.i18n.errorMessage(failure.error, 'teacherManage.courseEdit.updateError');
  });

  constructor() {
    toastFrom(() => this.errorMessage());
    const course = this.store.course();
    if (course) {
      this.form.patchValue({
        title: course.title,
        level: course.level || 'A1',
        description: course.description || '',
        price: (course.price ?? 0) / 10 ** currencyDigits(course.currency || 'usd'),
        currency: course.currency || 'usd',
        slug: course.slug || '',
        isPublished: !!course.isPublished,
        salesDescription: course.salesDescription || '',
        introVideoUrl: course.introVideoUrl || '',
        nextCourseId: course.nextCourseId ?? null,
        nextCourseCouponId: course.nextCourseCouponId ?? null,
        hotmartProductId: course.hotmartProductId || '',
        hotmartCheckoutUrl: course.hotmartCheckoutUrl || '',
        hotmartOwnAccount: course.hotmartCheckoutUrl ? Boolean(course.hotmartOwnAccount) : true
      });
      this.selectedNext.set(course.nextCourseId ?? null);
      this.addCurrency(course.currency);
      this.lockPrice(course.hotmartOfferCode || '');
      // Un curso sin publicar que ya tiene producto se sigue armando como de pago, aunque todavía no tenga precio.
      this.paid.set((course.price ?? 0) > 0 || (!course.isPublished && Boolean(course.hotmartProductId)));
    }
    this.form.controls.nextCourseId.valueChanges.subscribe(id => {
      this.selectedNext.set(id != null ? Number(id) : null);
      // Si el cupón elegido ya no sirve para el nuevo curso, se limpia
      const couponId = this.form.controls.nextCourseCouponId.value;
      if (couponId != null && !this.offerCoupons().some(c => c.id === Number(couponId))) this.form.controls.nextCourseCouponId.setValue(null);
    });
    this.courseService.getCourses().subscribe({
      next: list => this.otherCourses.set(list.filter(c => c.id !== this.store.courseId())),
      error: () => { /* sin lista, el select queda vacío */ }
    });
    this.couponService.list().subscribe({ next: list => this.coupons.set(list), error: () => { /* idem */ } });
  }

  /** Una oferta de Hotmart puede venir en una moneda que no se ofrece al escribir a mano. */
  private addCurrency(code: string | undefined): void {
    if (code && !this.currencies.some(c => c.code === code)) this.currencies = [...this.currencies, { code, label: code.toUpperCase() }];
  }

  private lockPrice(code: string): void {
    this.offerCode.set(code);
    for (const control of [this.form.controls.price, this.form.controls.currency]) {
      if (code) control.disable(); else control.enable();
    }
  }

  chooseOffer(choice: ChosenOffer | null): void {
    if (!choice) { this.lockPrice(''); this.needsLink.set(false); return; }
    this.lockPrice(choice.offerCode);
    this.needsLink.set(!choice.url && !this.form.controls.hotmartCheckoutUrl.value?.trim());
    this.form.controls.hotmartProductId.setValue(choice.productId);
    if (choice.url) this.form.controls.hotmartCheckoutUrl.setValue(`${choice.url}?off=${encodeURIComponent(choice.offerCode)}`);
    if (choice.price) {
      const currency = choice.price.currency.toLowerCase();
      this.addCurrency(currency);
      this.form.controls.currency.setValue(currency);
      this.form.controls.price.setValue(choice.price.amount / 10 ** currencyDigits(currency));
    }
  }

  checkIssues(): string[] {
    return this.store.course()?.hotmartCheck?.issues ?? [];
  }

  /** Slug actual guardado en el curso (el link a la página de venta solo existe si ya está guardado). */
  savedSlug(): string | null {
    return this.store.course()?.slug ?? null;
  }

  /** Ya guardado como publicado: antes de eso la página de venta responde «curso no encontrado». */
  savedPublished(): boolean {
    return !!this.store.course()?.isPublished;
  }

  /** Video de bienvenida ya guardado (URL de embed que normalizó el servidor). */
  savedIntroVideo(): string | null {
    return this.store.course()?.introVideoUrl ?? null;
  }

  needsVerifiedHotmart(): boolean {
    return Boolean(!this.isFree() && this.form.value.hotmartOwnAccount && this.form.value.hotmartCheckoutUrl?.trim()
      && !this.store.course()?.hotmartOwnAccount && !this.hotmartConnection()?.verified());
  }

  close(): void { this.store.close(); }

  /** Guarda el curso y, si se escribieron, las expectativas de venta. */
  save(): void {
    if (this.isSaving()) return;
    this.restoreHiddenPayment();
    // Sin precio se guardaría como gratis: no se publica así.
    const { isPublished, price } = this.form.getRawValue();
    if (this.paid() && isPublished && !(Number(price) > 0)) {
      this.toast.warning(this.i18n.t('teacherManage.courseEdit.paidWithoutPrice'));
      this.show('sale');
      return;
    }
    if (this.form.invalid || this.needsVerifiedHotmart()) {
      this.form.markAllAsTouched();
      this.show(this.form.controls.title.invalid ? 'info' : this.form.controls.slug.invalid ? 'publish' : 'sale');
      return;
    }
    const expectations = this.expectations();
    this.isSaving.set(true);
    (expectations?.dirty ? expectations.persist() : of(true)).subscribe(saved => {
      if (saved) { this.persist(); return; }
      this.isSaving.set(false);
      this.expectationsOpen.set(true);
      this.show('sale');
    });
  }

  /** En un curso gratis el cobro no se ve: algo a medio escribir ahí no puede impedir guardar. */
  private restoreHiddenPayment(): void {
    if (!this.isFree()) return;
    const { hotmartProductId, hotmartCheckoutUrl } = this.form.controls;
    if (hotmartProductId.valid && hotmartCheckoutUrl.valid && !this.form.hasError('hotmartProductMissing')) return;
    hotmartProductId.setValue(this.store.course()?.hotmartProductId || '');
    hotmartCheckoutUrl.setValue(this.store.course()?.hotmartCheckoutUrl || '');
  }

  private persist(): void {
    // getRawValue: con una oferta elegida el precio y la moneda están bloqueados pero se envían igual.
    const v = this.form.getRawValue();
    const payload = {
      title: v.title!,
      level: v.level || 'A1',
      description: v.description ?? undefined,
      // El precio se escribe en moneda y se manda en centavos
      price: this.paid() ? Math.round((Number(v.price) || 0) * 10 ** currencyDigits(v.currency || 'usd')) : 0,
      currency: v.currency || 'usd',
      isPublished: !!v.isPublished,
      salesDescription: v.salesDescription ?? '',
      // Vacío = quitar el video; el servidor valida el proveedor y devuelve la URL de embed
      introVideoUrl: (v.introVideoUrl ?? '').trim() || null,
      // Vacío = sin curso siguiente / sin cupón
      nextCourseId: v.nextCourseId != null ? Number(v.nextCourseId) : null,
      nextCourseCouponId: v.nextCourseId != null && v.nextCourseCouponId != null ? Number(v.nextCourseCouponId) : null,
      // Vacío = quitar (el curso vuelve a cobrarse en el sitio)
      hotmartProductId: (v.hotmartProductId ?? '').trim(),
      hotmartCheckoutUrl: (v.hotmartCheckoutUrl ?? '').trim(),
      hotmartOwnAccount: Boolean(v.hotmartOwnAccount)
    } as Record<string, unknown>;
    // '' quita la oferta que el curso tenía guardada.
    if (this.offerCode() || this.store.course()?.hotmartOfferCode) payload['hotmartOfferCode'] = this.offerCode();
    const slug = (v.slug ?? '').trim();
    if (slug) payload['slug'] = slug;

    this.isSaving.set(true);
    this.saveError.set(null);
    let data: FormData | Partial<Course> = payload;
    if (this.imageFile) {
      const form = new FormData();
      for (const [key, value] of Object.entries(payload)) {
        // The API treats an empty optional ID/URL as removal, just like JSON null.
        form.append(key, value == null ? '' : String(value));
      }
      form.append('image', this.imageFile);
      data = form;
    }
    this.courseService.updateCourse(this.store.courseId(), data).subscribe({
      next: updated => {
        this.keep(updated);
        this.close();
        this.toast.success(this.i18n.t('teacherManage.courseEdit.updated'));
      },
      error: error => {
        console.error('Error updating course:', error);
        this.isSaving.set(false);
        this.saveError.set({ error });
      }
    });
  }

  readonly deleting = signal(false);
  /** El servidor no dejó borrarlo porque tiene ventas o alumnos: se explica y se ofrece despublicarlo. */
  private readonly deleteBlocked = signal<{ error: unknown } | null>(null);
  readonly deleteBlockedMessage = computed(() => {
    const blocked = this.deleteBlocked();
    return blocked ? this.i18n.errorMessage(blocked.error) : '';
  });

  askDelete(): void {
    this.store.confirm('teacherManage.courseEdit.deleteTitle', 'teacherManage.courseEdit.deleteMessage', 'teacherManage.courseEdit.delete',
      () => this.deleteCourse(), 'danger', { title: this.store.course()?.title ?? '' });
  }

  private deleteCourse(): void {
    this.deleting.set(true);
    this.courseService.deleteCourse(this.store.courseId()).subscribe({
      next: () => {
        this.close();
        this.toast.success(this.i18n.t('teacherManage.courseEdit.deleted'));
        this.router.navigate(['/teacher/dashboard']);
      },
      error: error => {
        this.deleting.set(false);
        if (['course_has_orders', 'course_has_students'].includes(error?.error?.code)) this.deleteBlocked.set({ error });
        else this.toast.error(this.i18n.errorMessage(error, 'teacherManage.courseEdit.deleteError'));
      }
    });
  }

  unpublish(): void {
    this.deleting.set(true);
    this.courseService.updateCourse(this.store.courseId(), { isPublished: false }).subscribe({
      next: updated => {
        this.keep(updated);
        this.form.controls.isPublished.setValue(false);
        this.deleteBlocked.set(null);
        this.deleting.set(false);
        this.toast.success(this.i18n.t('teacherManage.courseEdit.unpublished'));
      },
      error: error => {
        this.deleting.set(false);
        this.toast.error(this.i18n.errorMessage(error, 'teacherManage.courseEdit.updateError'));
      }
    });
  }

  /** El PUT no devuelve las unidades, el conteo ni lo que solo trae el detalle: se conserva lo que había en pantalla. */
  private keep(updated: Course): void {
    const previous = this.store.course();
    this.store.course.set({ ...previous, ...updated, units: previous?.units, enrollmentCount: previous?.enrollmentCount });
  }
}
