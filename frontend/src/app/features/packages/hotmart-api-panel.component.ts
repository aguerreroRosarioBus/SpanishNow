import { Component, DestroyRef, inject, input, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { finalize, Observable } from 'rxjs';
import { I18nService } from '../../core/i18n/i18n.service';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { ToastService } from '../../core/services/toast.service';
import { ConfirmDialogComponent } from '../../shared/components/confirm-dialog/confirm-dialog.component';
import { ChatFormat } from '../chat/chat-format';
import { HotmartApiState } from './packages.model';
import { PackagesService } from './packages.service';

/** Conexión de consulta con Hotmart: carga las tres claves, muestra el estado y busca pagos sin aviso. */
@Component({
  selector: 'app-hotmart-api-panel',
  imports: [FormsModule, TranslatePipe, ConfirmDialogComponent],
  styleUrl: './class-commerce.component.scss',
  template: `
    <section class="surface commerce-guide" aria-labelledby="hotmart-api-title" [attr.aria-busy]="busy()">
      <h2 id="hotmart-api-title">{{ 'packages.hotmartApi.title' | t }}</h2>
      @if (state(); as s) {
        @if (editing()) {
          <p>{{ 'packages.hotmartApi.howTo' | t }}</p>
          <ol>
            @for (step of ['open', 'create', 'copy']; track step) { <li>{{ 'packages.hotmartApi.step.' + step | t }}</li> }
          </ol>
          <a class="btn btn-secondary" href="https://app.hotmart.com" target="_blank" rel="noopener noreferrer">{{ 'packages.hotmartApi.openHotmart' | t }}</a>
          <p class="notice">{{ 'packages.hotmartApi.privacy' | t }}</p>
          <form (ngSubmit)="save()" autocomplete="off">
            @for (field of fields; track field) {
              <label class="form-label" [for]="'hotmart-api-' + field">{{ 'packages.hotmartApi.field.' + field | t }}</label>
              <input [id]="'hotmart-api-' + field" [name]="field" class="form-control mb-2" type="password" autocomplete="off" spellcheck="false" maxlength="512"
                [ngModel]="values()[field]" (ngModelChange)="set(field, $event)" />
            }
            <div class="commerce-actions">
              <button type="submit" class="btn btn-primary" [disabled]="busy() || !complete()">{{ (busy() ? 'packages.hotmartApi.checking' : 'packages.hotmartApi.save') | t }}</button>
              <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="close()">{{ 'packages.commerce.back' | t }}</button>
            </div>
          </form>
        } @else if (s.status === 'disconnected') {
          <p>{{ 'packages.hotmartApi.intro' | t }}</p>
          <button type="button" class="btn btn-secondary" (click)="editing.set(true)">{{ 'packages.hotmartApi.connect' | t }}</button>
        } @else {
          @if (s.connected) {
            <p class="alert alert-success" role="status">{{ (s.account ? 'packages.hotmartApi.connectedAs' : 'packages.hotmartApi.connected') | t: { account: s.account ?? '' } }}</p>
            @if (s.checkedAt) { <p>{{ 'packages.hotmartApi.checkedAt' | t: { date: i18n.formatInstant(s.checkedAt, fmt.timeZone()) } }}</p> }
          } @else {
            <p class="alert alert-warning" role="alert">{{ 'packages.hotmartApi.rejected' | t }}</p>
          }
          <div class="commerce-actions">
            @if (s.connected) { <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="sync()">{{ (busy() ? 'packages.hotmartApi.searching' : 'packages.hotmartApi.search') | t }}</button> }
            <button type="button" class="btn" [class.btn-primary]="!s.connected" [class.btn-ghost]="s.connected" [disabled]="busy()" (click)="editing.set(true)">{{ 'packages.hotmartApi.replace' | t }}</button>
            <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="removing.set(true)">{{ 'packages.hotmartApi.disconnect' | t }}</button>
          </div>
        }
      } @else if (failed()) {
        <p class="alert alert-danger" role="alert">{{ 'packages.hotmartApi.loadError' | t }}</p>
        <button type="button" class="btn btn-secondary" (click)="load()">{{ 'packages.admin.reload' | t }}</button>
      } @else {
        <p role="status" class="loading-text">{{ 'packages.commerce.loading' | t }}</p>
      }
      <app-confirm-dialog [show]="removing()" [title]="'packages.hotmartApi.disconnectTitle' | t" [message]="'packages.hotmartApi.disconnectMessage' | t"
        [confirmText]="'packages.hotmartApi.disconnect' | t" type="danger" (confirmed)="disconnect()" (cancelled)="removing.set(false)" />
    </section>
  `,
})
export class HotmartApiPanelComponent {
  private readonly api = inject(PackagesService);
  private readonly toast = inject(ToastService);
  private readonly destroy = inject(DestroyRef);
  readonly i18n = inject(I18nService);
  readonly fmt = inject(ChatFormat);
  readonly state = input<HotmartApiState | null>(null);
  readonly failed = input(false);
  readonly changed = output<HotmartApiState>();
  readonly reload = output<void>();
  readonly synced = output<void>();
  readonly fields = ['clientId', 'clientSecret', 'basic'] as const;
  readonly values = signal({ clientId: '', clientSecret: '', basic: '' });
  readonly editing = signal(false);
  readonly removing = signal(false);
  readonly busy = signal(false);

  load() { this.reload.emit(); }
  set(field: (typeof this.fields)[number], value: string) { this.values.update(current => ({ ...current, [field]: value })); }
  complete() { return this.fields.every(field => this.values()[field].trim()); }
  close() {
    this.values.set({ clientId: '', clientSecret: '', basic: '' });
    this.editing.set(false);
  }

  private run<T>(request: Observable<T>, done: (value: T) => void) {
    if (this.busy()) return;
    this.busy.set(true);
    request.pipe(takeUntilDestroyed(this.destroy), finalize(() => this.busy.set(false)))
      .subscribe({ next: done, error: error => this.toast.error(this.api.error(error)) });
  }

  save() {
    if (!this.complete()) return;
    this.run(this.api.connectHotmartApi(this.values()), state => {
      this.close();
      this.changed.emit(state);
      this.toast.success(this.i18n.t('packages.hotmartApi.saved'));
    });
  }

  disconnect() {
    this.removing.set(false);
    this.run(this.api.disconnectHotmartApi(), state => this.changed.emit(state));
  }

  sync() {
    this.run(this.api.syncHotmart(), result => {
      const key = result.needsReview ? 'review' : result.recovered ? 'found' : 'none';
      this.toast.success(this.i18n.t(`packages.hotmartApi.result.${key}`, { recovered: result.recovered, review: result.needsReview }));
      this.synced.emit();
    });
  }
}
