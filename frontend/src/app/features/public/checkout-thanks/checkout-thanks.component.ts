import { Component, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { AuthService } from '../../../core/services/auth.service';
import { EnrollmentService } from '../../../core/services/enrollment.service';
import { PublicCatalogService } from '../../../core/services/public-catalog.service';
import { forgetPendingPurchase, pendingPurchaseCourse, pendingPurchaseRef } from '../../../shared/utils/pending-purchase';

const POLL_INTERVAL_MS = 2000;
const POLL_MAX_MS = 120000;
/** Si el aviso de Hotmart no llegó a los 30 segundos, se le pregunta; y dos veces más mientras sigue esperando. */
const ASK_AT_MS = [30000, 60000, 90000];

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
  private catalog = inject(PublicCatalogService);
  private destroyRef = inject(DestroyRef);

  state = signal<'anonymous' | 'waiting' | 'ready' | 'later'>('anonymous');
  readonly asking = signal(false);
  courseId = signal<number | null>(null);
  private readonly timers: ReturnType<typeof setTimeout>[] = [];
  private startedAt = 0;
  private asked = 0;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => this.timers.forEach(clearTimeout));
    if (!this.auth.isAuthenticated() || !this.auth.isStudent()) {
      // Sin sesión no se puede ver si llegó, pero sí pedir que se busque: el acceso llega por correo.
      for (const delay of ASK_AT_MS) this.timers.push(setTimeout(() => this.ask(), delay));
      return;
    }
    const courseId = pendingPurchaseCourse();
    if (courseId === null) { this.state.set('later'); return; }
    this.courseId.set(courseId);
    this.state.set('waiting');
    this.startedAt = Date.now();
    this.poll(courseId);
  }

  private ask(): void {
    const ref = pendingPurchaseRef();
    if (ref) this.catalog.confirmPurchase(ref).subscribe({ error: () => { /* queda la revisión periódica */ } });
  }

  private poll(courseId: number): void {
    const retry = () => {
      const elapsed = Date.now() - this.startedAt;
      if (elapsed >= POLL_MAX_MS) { this.state.set('later'); return; }
      if (this.asked < ASK_AT_MS.length && elapsed >= ASK_AT_MS[this.asked]) {
        this.asked += 1;
        this.asking.set(true);
        this.ask();
      }
      this.timers.push(setTimeout(() => this.poll(courseId), POLL_INTERVAL_MS));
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
