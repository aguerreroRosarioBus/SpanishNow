import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PendingRequestsService } from '../../../core/services/pending-requests.service';
import { SETTLE_KEEP_MS, SETTLE_MAX_MS, SettleDirective } from './settle.directive';

@Component({ standalone: true, imports: [SettleDirective],
  template: `<div class="host" [appSettle]="tab()"><p id="texto">{{ tab() }}</p><input type="radio" name="opcion" checked></div>` })
class Host { tab = signal('uno'); }

describe('SettleDirective: la pantalla aparece completa', () => {
  let pending: PendingRequestsService;
  beforeEach(() => { vi.useFakeTimers(); TestBed.configureTestingModule({ imports: [Host] }); pending = TestBed.inject(PendingRequestsService); });
  afterEach(() => vi.useRealTimers());
  const setup = () => {
    const f = TestBed.createComponent(Host); f.autoDetectChanges(); TestBed.tick();
    const host: HTMLElement = f.nativeElement.querySelector('.host');
    return { f, host, busy: () => host.hasAttribute('data-settling'), change: (tab: string) => { f.componentInstance.tab.set(tab); f.detectChanges(); TestBed.tick(); } };
  };

  it('sin lecturas en curso no oculta nada', () => {
    const { host, busy, change } = setup();
    expect(busy()).toBe(false); change('dos');
    expect(busy()).toBe(false); expect(host.querySelector('.settle-keep')).toBeNull(); expect(host.style.minHeight).toBe('');
  });

  it('deja a la vista lo anterior y espera a la última lectura, también las encadenadas', () => {
    const { host, busy, change } = setup();
    const first = pending.track(); change('dos');
    const copy = host.querySelector('.settle-keep')!;
    expect(copy.textContent).toBe('uno'); expect(copy.getAttribute('aria-hidden')).toBe('true');
    expect(copy.querySelector('[id], [name]')).toBeNull(); expect(host.querySelectorAll('#texto').length).toBe(1);
    expect(busy()).toBe(true); expect(host.getAttribute('aria-busy')).toBe('true');
    vi.advanceTimersByTime(100); first(); const second = pending.track(); vi.advanceTimersByTime(100);
    expect(busy()).toBe(true);
    second(); vi.advanceTimersByTime(100);
    expect(busy()).toBe(false); expect(host.querySelector('.settle-keep')).toBeNull(); expect(host.hasAttribute('aria-busy')).toBe(false);
  });

  it('si tarda retira la copia para mostrar la silueta y nunca espera más que el tope', () => {
    const { host, busy, change } = setup();
    pending.track(); change('dos');
    vi.advanceTimersByTime(SETTLE_KEEP_MS + 50);
    expect(host.querySelector('.settle-keep')).toBeNull(); expect(host.hasAttribute('data-shape')).toBe(true); expect(busy()).toBe(true);
    vi.advanceTimersByTime(SETTLE_MAX_MS);
    expect(busy()).toBe(false); expect(host.hasAttribute('data-shape')).toBe(false);
  });

  it('las imágenes vuelven a su lugar si la pantalla anterior sigue viva', () => {
    const { host, change } = setup(); const image = document.createElement('img'); host.appendChild(image);
    const done = pending.track(); change('dos');
    expect(host.querySelector('.settle-keep')!.contains(image)).toBe(true); expect(host.querySelectorAll('img').length).toBe(2);
    done(); vi.advanceTimersByTime(100);
    expect(image.parentElement).toBe(host); expect(host.querySelectorAll('img').length).toBe(1);
  });
});
