import { Component, computed, input, signal } from '@angular/core';

/** Foto del docente o, si no cargó una (o no abre), su inicial. Decorativa: el nombre siempre va escrito al lado. */
@Component({
  selector: 'app-teacher-photo',
  template: `
    @if (url() && url() !== broken()) { <img [src]="url()" alt="" (error)="broken.set(url())"> }
    @else { <span aria-hidden="true">{{ initial() }}</span> }`,
  host: { '[style.--photo-size.px]': 'size()' },
  styles: [`
    :host { display: block; flex: none; width: var(--photo-size); height: var(--photo-size); border-radius: 50%; overflow: hidden; background: var(--color-highlight); }
    img { width: 100%; height: 100%; object-fit: cover; object-position: 50% 15%; }
    span { display: grid; place-items: center; height: 100%; font: 600 calc(var(--photo-size) * .4)/1 var(--font-heading); color: var(--color-ink); }
  `]
})
export class TeacherPhotoComponent {
  /** Las ofertas viejas pueden no traerlo. */
  readonly name = input<string | null | undefined>('');
  readonly url = input<string | null | undefined>(null);
  readonly size = input(64);
  readonly broken = signal<string | null | undefined>(undefined);
  readonly initial = computed(() => (this.name() ?? '').trim().charAt(0).toLocaleUpperCase());
}
