import { Component, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Observable } from 'rxjs';
import { TranslatePipe } from '../../core/i18n/translate.pipe';
import { I18nService } from '../../core/i18n/i18n.service';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { IconComponent } from '../../shared/components/icon/icon.component';
import { ClassSettings } from './packages.model';
import { PackagesService } from './packages.service';
import { TeacherPhotoComponent } from './teacher-photo.component';

/** Cómo se presenta el docente cuando un alumno compra: su foto y la página donde muestra todos los paquetes. */
@Component({
  selector: 'app-teacher-storefront',
  imports: [FormsModule, TranslatePipe, IconComponent, TeacherPhotoComponent],
  template: `
    <div class="photo-row">
      <app-teacher-photo [name]="auth.currentUser()?.name ?? ''" [url]="settings().photoUrl" [size]="96" />
      <div>
        <p>{{ (settings().photoUrl ? 'packages.shop.photoAlt' : 'packages.shop.presentationNone') | t }}</p>
        <div class="photo-actions">
          <input #file type="file" hidden accept="image/jpeg,image/png,image/webp" data-testid="photo-file" (change)="upload(file)">
          <button type="button" class="btn btn-secondary" [disabled]="busy()" (click)="file.click()"><app-icon name="upload" [size]="18" />{{ (settings().photoUrl ? 'packages.shop.change' : 'packages.shop.upload') | t }}</button>
          @if (settings().photoUrl) { <button type="button" class="btn btn-ghost" [disabled]="busy()" (click)="remove()">{{ 'packages.shop.remove' | t }}</button> }
        </div>
        <small>{{ 'packages.shop.photoHint' | t }}</small>
      </div>
    </div>
    <form (ngSubmit)="saveWebsite()" novalidate>
      <label for="teacherWebsite" class="form-label">{{ 'packages.shop.website' | t }}</label>
      <input id="teacherWebsite" name="teacherWebsite" type="url" class="form-control" maxlength="300" placeholder="https://" autocomplete="url"
        [ngModel]="website()" (ngModelChange)="website.set($event)" [attr.aria-invalid]="!valid()" aria-describedby="teacherWebsiteHint">
      <small id="teacherWebsiteHint" [class.text-danger]="!valid()">{{ (valid() ? 'packages.shop.websiteHint' : 'packages.shop.websiteBad') | t }}</small>
      <button type="submit" class="btn btn-primary" [disabled]="busy() || !valid() || !changed()">{{ 'packages.shop.websiteSave' | t }}</button>
    </form>`,
  styles: [`
    :host { display: grid; gap: 24px; padding-top: 16px; }
    p { margin: 0 0 12px; }
    small { display: block; margin-top: 8px; font-size: .9375rem; color: var(--color-text-light); }
    .photo-row { display: flex; flex-wrap: wrap; align-items: center; gap: 20px; }
    .photo-row > div { flex: 1 1 240px; }
    .photo-actions { display: flex; flex-wrap: wrap; gap: 12px; }
    form { max-width: 560px; }
    form .btn { margin-top: 14px; }
  `]
})
export class TeacherStorefrontComponent {
  readonly auth = inject(AuthService);
  private readonly api = inject(PackagesService);
  private readonly i18n = inject(I18nService);
  private readonly toast = inject(ToastService);
  readonly settings = input.required<ClassSettings>();
  readonly changed$ = output<ClassSettings>({ alias: 'changed' });
  readonly busy = signal(false);
  readonly website = signal('');
  readonly valid = computed(() => {
    const value = this.website().trim();
    if (!value) return true;
    try { const url = new URL(value); return url.protocol === 'https:' && url.hostname.includes('.'); } catch { return false; }
  });
  readonly changed = computed(() => this.website().trim() !== (this.settings().websiteUrl ?? ''));
  constructor() { effect(() => { const saved = this.settings().websiteUrl ?? ''; untracked(() => this.website.set(saved)); }); }
  upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = ''; // elegir otra vez la misma foto tiene que volver a subirla
    if (file) this.save(this.api.uploadPhoto(file), 'packages.shop.photoSaved');
  }
  remove() { this.save(this.api.removePhoto(), 'packages.shop.photoRemoved'); }
  saveWebsite() { if (this.valid() && this.changed()) this.save(this.api.website(this.website().trim()), 'packages.shop.websiteSaved'); }
  private save(request: Observable<ClassSettings>, message: string) {
    if (this.busy()) return;
    this.busy.set(true);
    request.subscribe({
      next: settings => { this.busy.set(false); this.changed$.emit(settings); this.toast.success(this.i18n.t(message)); },
      error: error => { this.busy.set(false); this.toast.error(this.api.error(error)); }
    });
  }
}
