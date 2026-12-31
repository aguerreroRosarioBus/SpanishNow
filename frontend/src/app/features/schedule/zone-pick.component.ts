import { Component, computed, inject, input, output, signal } from '@angular/core';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { TimeZoneSelectComponent } from '../../shared/components/time-zone-select/time-zone-select.component';
import { COMMON_ZONES, zoneCity, zoneKey } from './agenda.logic';

/** La docente elige la zona que le dijo el alumno: primero las habituales, y «Otra» abre el buscador completo. */
@Component({
  selector: 'app-zone-pick', standalone: true, imports: [TranslatePipe, TimeZoneSelectComponent],
  template: `
    <select class="form-select" [id]="inputId()" [disabled]="disabled()" [attr.aria-label]="label() || null" (change)="pick($any($event.target).value)">
      <option value="" [selected]="!value() && !searching()" disabled>{{ 'agenda.zone.choose' | t }}</option>
      @for (z of zones(); track z) { <option [value]="z" [selected]="z === value() && !searching()">{{ name(z) }}</option> }
      <option value="other" [selected]="searching()">{{ 'agenda.zone.other' | t }}</option>
    </select>
    @if (searching()) { <app-time-zone-select class="search" [inputId]="inputId() + '-search'" variant="pilot" [label]="'agenda.zone.search' | t" [value]="value() || ''" (valueChange)="found($event)" /> }`,
  styles: [`:host { display: block; min-width: 0; } .search { display: block; margin-top: 10px; }`]
})
export class ZonePickComponent {
  private i18n = inject(I18nService);
  inputId = input.required<string>(); value = input<string | null>(null); label = input(''); disabled = input(false);
  valueChange = output<string>();
  searching = signal(false);
  zones = computed(() => [...new Set([...COMMON_ZONES, 'America/Phoenix', ...(this.value() ? [this.value()!] : [])])]);
  name(zone: string): string { const key = zoneKey(zone); return key ? this.i18n.t(`${key}Long`) : zoneCity(zone); }
  pick(value: string): void { this.searching.set(value === 'other'); if (value && value !== 'other') this.valueChange.emit(value); }
  found(zone: string): void { if (zone && zone !== this.value()) { this.valueChange.emit(zone); this.searching.set(false); } }
}
