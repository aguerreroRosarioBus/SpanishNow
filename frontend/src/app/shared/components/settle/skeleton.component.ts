import { Component, input } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';

/** Silueta de la pantalla mientras `appSettle` espera. Solo se ve si la espera se nota (ver styles.scss). */
@Component({
  selector: 'app-skeleton', standalone: true, imports: [TranslatePipe],
  template: `<span class="visually-hidden" role="status">{{ 'nav.loading' | t }}</span>
    <div class="shape" aria-hidden="true">
      @if (title()) { <i class="line title"></i><i class="line"></i> }
      <div class="block"><i class="line strong"></i><i class="line"></i><i class="line short"></i></div>
      <div class="block"><i class="line strong"></i><i class="line"></i><i class="line short"></i></div>
    </div>`,
  styles: [`
    .shape { display: grid; gap: 14px; }
    .line { display: block; width: 56%; height: 14px; border-radius: 7px; background: var(--color-track); opacity: .7; }
    .title { width: 260px; max-width: 70%; height: 30px; border-radius: 10px; }
    .title + .line { width: 180px; margin-bottom: 10px; }
    .strong { width: 32%; height: 20px; border-radius: 10px; }
    .short { width: 24%; }
    .block { display: grid; gap: 14px; padding: 28px 24px; background: #fff; border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); }
  `]
})
export class SkeletonComponent { title = input(true); }
