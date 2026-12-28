import { Directive, ElementRef, Injector, OnChanges, afterNextRender, effect, inject, input, untracked } from '@angular/core';
import { PendingRequestsService } from '../../../core/services/pending-requests.service';

/** Tope de espera: pasado este tiempo se muestra lo que haya, con los avisos de carga propios de cada bloque. */
export const SETTLE_MAX_MS = 6000;
/** Mientras tanto sigue a la vista lo anterior; si la espera pasa de esto, se muestra la silueta. */
export const SETTLE_KEEP_MS = 450;
/** La silueta, si aparece, dura lo suficiente para no ser otro parpadeo. */
const SKELETON_MIN_MS = 350;
const CHECK_MS = 25;

/**
 * Muestra una región completa de una sola vez. Al cambiar `appSettle` (otra pantalla, otra pestaña) deja a la vista
 * lo anterior hasta que terminan todas las lecturas de lo nuevo, también las que se piden en cadena, para que los
 * bloques no aparezcan a destiempo ni haya un destello vacío. Si nada se está leyendo, el cambio es inmediato.
 * Los estilos (`data-settling`, `.settle-keep`) están en styles.scss.
 */
@Directive({ selector: '[appSettle]', standalone: true })
export class SettleDirective implements OnChanges {
  appSettle = input.required<unknown>();
  /** Todavía no hay contenido que mostrar (p. ej. se descarga la pantalla): mantiene la espera. */
  settleHold = input(false);
  private host: HTMLElement = inject(ElementRef).nativeElement;
  private pending = inject(PendingRequestsService);
  private injector = inject(Injector);
  private run = 0;
  private started = false;
  private copy: HTMLElement | null = null;
  private images: [HTMLImageElement, HTMLImageElement][] = [];

  constructor() {
    effect(onCleanup => {
      this.appSettle();
      const hold = this.settleHold();
      const run = ++this.run;
      let timer: ReturnType<typeof setTimeout> | undefined;
      onCleanup(() => { this.run++; clearTimeout(timer); });
      untracked(() => {
        if (hold) { this.settling(true); return; }
        // Después de dibujar: los componentes nuevos ya pidieron lo suyo y todavía no se pintó nada.
        afterNextRender(() => {
          if (run !== this.run) return;
          if (this.pending.idle) { this.finish(); return; }
          this.settling(true);
          const start = Date.now();
          let quiet = 0;
          let shape = 0;
          const check = () => {
            if (run !== this.run) return;
            const now = Date.now();
            if (!shape && now - start >= SETTLE_KEEP_MS) { shape = now; this.dropCopy(); }
            // Dos veces seguidas en calma: la primera respuesta puede disparar otra lectura.
            quiet = this.pending.idle ? quiet + 1 : 0;
            const ready = quiet >= 2 && (!shape || now - shape >= SKELETON_MIN_MS);
            if (ready || now - start >= SETTLE_MAX_MS) { this.finish(); return; }
            timer = setTimeout(check, CHECK_MS);
          };
          timer = setTimeout(check, CHECK_MS);
        }, { injector: this.injector });
      });
    });
  }

  /** Corre antes de que la plantilla cambie el contenido: es el momento de guardar lo que se ve. */
  ngOnChanges(): void {
    if (this.started && !this.copy) this.keep();
    this.started = true;
  }

  /** Deja a la vista una copia quieta del contenido actual. La pantalla la pide justo antes de cambiar de ruta. */
  keep(): void {
    if (this.host.hasAttribute('data-settling')) return;
    const copy = document.createElement('div');
    copy.className = 'settle-keep';
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    for (const node of Array.from(this.host.childNodes)) copy.appendChild(node.cloneNode(true));
    copy.querySelectorAll('.settle-skeleton, iframe, video, audio, canvas, script, dialog').forEach(node => node.remove());
    // Las imágenes reales pasan a la copia y dejan su doble en el lugar: una imagen clonada parpadea un cuadro.
    const originals = Array.from(this.host.querySelectorAll('img')).filter(image => !image.closest('iframe, video, dialog'));
    const doubles = Array.from(copy.querySelectorAll('img'));
    if (originals.length === doubles.length) this.images = originals.map((image, n) => {
      const double = doubles[n];
      const place = document.createComment('');
      double.replaceWith(place); image.replaceWith(double); place.replaceWith(image);
      return [image, double];
    });
    // Sin identificadores repetidos ni opciones que compitan con las del contenido nuevo.
    copy.querySelectorAll('[id], [name], [autofocus], [data-tour], [data-testid]').forEach(node => ['id', 'name', 'autofocus', 'data-tour', 'data-testid'].forEach(name => node.removeAttribute(name)));
    this.host.style.minHeight = `${this.host.offsetHeight}px`;
    this.host.appendChild(this.copy = copy);
    this.settling(true);
  }

  private finish(): void { this.dropCopy(); this.settling(false); }

  private dropCopy(): void {
    // Si la pantalla anterior sigue viva (misma pantalla, otros datos), cada imagen vuelve a su lugar.
    for (const [image, double] of this.images) if (this.copy?.contains(image)) double.replaceWith(image); else double.remove();
    this.images = [];
    this.copy?.remove();
    this.copy = null;
    this.host.style.minHeight = '';
    this.host.toggleAttribute('data-shape', this.host.hasAttribute('data-settling'));
  }

  private settling(on: boolean): void {
    this.host.toggleAttribute('data-settling', on);
    if (on) { this.host.setAttribute('aria-busy', 'true'); return; }
    this.host.removeAttribute('aria-busy');
    this.host.removeAttribute('data-shape');
  }
}
