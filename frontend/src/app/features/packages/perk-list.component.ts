import { Component, input } from '@angular/core';
import { IconComponent } from '../../shared/components/icon/icon.component';

export interface Perk { icon: string; title: string; text: string }

/** Lista corta de lo que importa antes de comprar: ícono, qué es y un detalle. */
@Component({
  selector: 'app-perk-list',
  imports: [IconComponent],
  template: `<ul>@for (perk of perks(); track perk.icon) {
    <li><span class="perk-icon"><app-icon [name]="perk.icon" [size]="24" /></span><div><strong>{{ perk.title }}</strong><p>{{ perk.text }}</p></div></li>
  }</ul>`,
  styles: [`
    ul { display: grid; gap: 18px; margin: 0; padding: 0; list-style: none; }
    li { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 14px; align-items: center; }
    .perk-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: 12px; background: var(--color-highlight); color: var(--color-ink); }
    strong { font-size: 1.0625rem; }
    p { margin: 0; color: var(--color-text-light); }
  `]
})
export class PerkListComponent { readonly perks = input.required<Perk[]>(); }
