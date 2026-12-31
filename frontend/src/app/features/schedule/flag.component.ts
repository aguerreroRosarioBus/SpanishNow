import { Component, input } from '@angular/core';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { Flag } from './agenda.logic';

/** Bandera dibujada: los emoji de bandera no se ven en Windows. */
@Component({
  selector: 'app-flag', standalone: true, imports: [TranslatePipe],
  template: `
    @if (country(); as c) {
      <svg viewBox="0 0 30 20" role="img" [attr.aria-label]="'agenda.flag.' + c | t">
        @switch (c) {
          @case ('ar') { <path fill="#74acdf" d="M0 0h30v20H0z" /><path fill="#fff" d="M0 6.67h30v6.66H0z" /><circle cx="15" cy="10" r="2.3" fill="#f6b40e" /> }
          @case ('us') {
            <path fill="#fff" d="M0 0h30v20H0z" /><path stroke="#b22234" stroke-width="1.54" d="M0 .77h30M0 3.85h30M0 6.92h30M0 10h30M0 13.08h30M0 16.15h30M0 19.23h30" />
            <path fill="#3c3b6e" d="M0 0h13v10.77H0z" /><path stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="0 2.8" d="M2.2 2h9M2.2 5.4h9M2.2 8.8h9" />
          }
          @case ('uk') {
            <path fill="#012169" d="M0 0h30v20H0z" /><path stroke="#fff" stroke-width="4" d="M0 0l30 20M30 0L0 20" /><path stroke="#c8102e" stroke-width="1.5" d="M0 0l30 20M30 0L0 20" />
            <path stroke="#fff" stroke-width="6.6" d="M15 0v20M0 10h30" /><path stroke="#c8102e" stroke-width="4" d="M15 0v20M0 10h30" />
          }
        }
      </svg>
    }`,
  styles: [`:host { display: inline-flex; flex: none; } svg { width: 27px; height: 18px; border-radius: 3px; box-shadow: 0 0 0 1px var(--color-card-border); }`]
})
export class FlagComponent { country = input<Flag>(null); }
