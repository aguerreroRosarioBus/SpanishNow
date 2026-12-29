import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { AuthService } from '../../../core/services/auth.service';
import { EnrollmentService } from '../../../core/services/enrollment.service';
import { forgetPendingPurchase, pendingPurchaseCourse } from '../../../shared/utils/pending-purchase';

const POLL_INTERVAL_MS = 2000;
const POLL_MAX_MS = 30000;

/**
 * Página de agradecimiento de Hotmart: no recibe datos de la compra. Sin sesión es solo un aviso condicional; con sesión
 * espera a que el curso que se fue a comprar aparezca entre los del alumno, sin pedirle que vuelva a entrar.
 */
@Component({
  selector: 'app-checkout-thanks',
  standalone: true,
  imports: [TranslatePipe, RouterLink],
  templateUrl: './checkout-thanks.component.html',
  styleUrl: './checkout-thanks.component.scss'
})
export class CheckoutThanksComponent implements OnInit {
  private auth = inject(AuthService);
  private enrollments = inject(EnrollmentService);
  private destroyRef = inject(DestroyRef);

  state = signal<'anonymous' | 'waiting' | 'ready' | 'later'>('anonymous');
  courseId = signal<number | null>(null);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private startedAt = 0;

  ngOnInit(): void {
    if (!this.auth.isAuthenticated() || !this.auth.isStudent()) return;
    const courseId = pendingPurchaseCourse();
    if (courseId === null) { this.state.set('later'); return; }
    this.courseId.set(courseId);
    this.state.set('waiting');
    this.startedAt = Date.now();
    this.destroyRef.onDestroy(() => { if (this.timer) clearTimeout(this.timer); });
    this.poll(courseId);
  }

  private poll(courseId: number): void {
    const retry = () => {
      if (Date.now() - this.startedAt >= POLL_MAX_MS) { this.state.set('later'); return; }
      this.timer = setTimeout(() => this.poll(courseId), POLL_INTERVAL_MS);
    };
    this.enrollments.getMyCourses().subscribe({
      next: list => {
        if (!list.some(e => e.courseId === courseId)) return retry();
        forgetPendingPurchase();
        this.state.set('ready');
      },
      error: retry
    });
  }
}
