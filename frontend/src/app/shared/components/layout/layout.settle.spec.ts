import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { pendingRequestsInterceptor } from '../../../core/services/pending-requests.service';
import { LayoutComponent } from './layout.component';

@Component({ standalone: true, template: 'conversación' }) class Chat {}
@Component({ standalone: true, template: 'agenda' }) class Agenda {}

describe('LayoutComponent: la espera siempre termina', () => {
  it('entre pantallas distintas, en la misma con otros datos y si la navegación falla', async () => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([pendingRequestsInterceptor])), provideHttpClientTesting(),
      provideRouter([{ path: 'chat/:id', component: Chat }, { path: 'agenda', component: Agenda }])] });
    const f = TestBed.createComponent(LayoutComponent); f.autoDetectChanges();
    const router = TestBed.inject(Router);
    const wrapper: HTMLElement = f.nativeElement.querySelector('.content-wrapper');
    for (const url of ['/agenda', '/chat/1', '/chat/2', '/agenda', '/agenda?x=1']) {
      await router.navigateByUrl(url); await f.whenStable();
      TestBed.inject(HttpTestingController).match(() => true).forEach(r => r.flush({}));
      await new Promise(resolve => setTimeout(resolve, 120));
      expect(wrapper.hasAttribute('data-settling'), url).toBe(false);
      expect(wrapper.querySelector('.settle-keep'), url).toBeNull();
      expect(wrapper.textContent, url).toContain(url.startsWith('/chat') ? 'conversación' : 'agenda');
    }
  });
});
