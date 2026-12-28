import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FeaturesService } from './features.service';

const KEY = 'spanishnow.features';
describe('FeaturesService: el menú arranca con la última respuesta', () => {
  beforeEach(() => { localStorage.removeItem(KEY); TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] }); });
  afterEach(() => localStorage.removeItem(KEY));

  it('primera visita: no se sabe nada hasta la respuesta, que queda guardada', () => {
    const service = TestBed.inject(FeaturesService);
    expect(service.known()).toBe(false); service.load();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/features')).flush({ chat: true });
    expect(service.known()).toBe(true); expect(service.enabled('chat')).toBe(true);
    expect(JSON.parse(localStorage.getItem(KEY)!)).toEqual({ chat: true });
  });

  it('la respuesta actual manda sobre la guardada', () => {
    localStorage.setItem(KEY, JSON.stringify({ chat: true }));
    const service = TestBed.inject(FeaturesService);
    expect(service.known()).toBe(true); expect(service.enabled('chat')).toBe(true); service.load();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/features')).flush({ chat: false });
    expect(service.enabled('chat')).toBe(false);
  });

  it('si el servidor falla, todo queda apagado y un dato dañado no rompe', () => {
    localStorage.setItem(KEY, '{roto');
    const service = TestBed.inject(FeaturesService); expect(service.known()).toBe(false); service.load();
    TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/features')).flush('', { status: 500, statusText: 'x' });
    expect(service.known()).toBe(true); expect(service.enabled('chat')).toBe(false);
  });
});
