import { Component, computed, inject, signal } from '@angular/core';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { AuthService } from '../../../core/services/auth.service';
import { toastFrom } from '../../../core/services/toast.service';
import { LegalService } from '../legal.service';

/** Botón de arrepentimiento: pide cancelar una compra sin iniciar sesión y muestra el código en el momento. */
@Component({
  selector: 'app-withdrawal',
  standalone: true,
  imports: [ReactiveFormsModule, RouterLink, TranslatePipe],
  templateUrl: './withdrawal.component.html',
  styleUrl: './withdrawal.component.scss'
})
export class WithdrawalComponent {
  private legal = inject(LegalService);
  private i18n = inject(I18nService);

  form = inject(FormBuilder).nonNullable.group({
    email: [inject(AuthService).currentUser()?.email || '', [Validators.required, Validators.email]],
    detail: ['']
  });
  readonly busy = signal(false);
  readonly receipt = signal<{ code: string; email: string } | null>(null);
  private failure = signal<unknown>(null);
  readonly errorMessage = computed(() => this.failure() ? this.i18n.errorMessage(this.failure()) : '');

  constructor() { toastFrom(() => this.errorMessage()); }

  submit(): void {
    if (this.busy()) return;
    if (this.form.invalid) { this.form.markAllAsTouched(); return; }
    this.busy.set(true);
    this.failure.set(null);
    const { email, detail } = this.form.getRawValue();
    this.legal.requestWithdrawal({ email: email.trim(), detail: detail.trim(), locale: this.i18n.locale() }).subscribe({
      next: receipt => { this.receipt.set(receipt); this.busy.set(false); },
      error: error => { this.failure.set(error); this.busy.set(false); }
    });
  }

  invalid(): boolean {
    const control = this.form.controls.email;
    return control.invalid && control.touched;
  }
}
