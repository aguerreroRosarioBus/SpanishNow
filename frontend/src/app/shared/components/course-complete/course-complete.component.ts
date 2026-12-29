import { Component, computed, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../core/services/auth.service';
import { CertificateService } from '../../../core/services/certificate.service';
import { I18nService } from '../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { CertificateStatus } from '../../../core/models/course.model';
import { NextCourseOffer } from '../../../core/models/sales.model';
import { IconComponent } from '../icon/icon.component';
import { NextCourseCardComponent } from '../next-course-card/next-course-card.component';
import { toastFrom } from '../../../core/services/toast.service';

/** Felicitación al terminar un curso: el certificado (se emite aquí mismo) y el curso siguiente de la serie. */
@Component({
  selector: 'app-course-complete',
  standalone: true,
  imports: [TranslatePipe, RouterLink, IconComponent, NextCourseCardComponent],
  template: `
    <section class="finished" [attr.aria-label]="'student.congrats' | t">
      <app-icon name="award" [size]="34" class="finished__icon" />
      <h2 class="finished__title">{{ 'student.congrats' | t }}</h2>
      <p class="finished__text">{{ 'student.finishedCourse' | t: { course: courseTitle() } }}</p>

      @if (code(); as value) {
        <div class="finished__actions">
          <a class="btn btn-primary" [href]="pdfUrl(value)" target="_blank" rel="noopener">
            <app-icon name="download" [size]="15" />{{ 'student.downloadPdf' | t }}
          </a>
          <a class="btn btn-secondary" [href]="verificationUrl(value)" target="_blank" rel="noopener">{{ 'student.verifyLink' | t }}</a>
        </div>
      } @else {
        <form class="finished__form" (submit)="$event.preventDefault(); issue()">
          <label class="form-label" [attr.for]="'finishedName' + enrollmentId()">{{ 'student.confirmName' | t }}</label>
          <div class="finished__actions">
            <input type="text" class="form-control" [id]="'finishedName' + enrollmentId()" maxlength="100"
                   [value]="name()" (input)="typed.set($any($event.target).value)" />
            <button type="submit" class="btn btn-primary" [disabled]="issuing() || !name().trim()">
              @if (issuing()) { <span class="spinner-border spinner-border-sm" role="status" aria-hidden="true"></span> }
              {{ 'student.getCertificate' | t }}
            </button>
          </div>
        </form>
      }
      <a class="finished__back" routerLink="/student/progress">{{ 'student.myProgress' | t }}</a>
    </section>
    @if (next(); as offer) {
      <app-next-course-card [offer]="offer" [courseId]="nextCourseId()" />
    }
  `,
  styles: [`
    :host { display: flex; flex-direction: column; gap: var(--spacing-md); margin-bottom: var(--spacing-md); }
    .finished { text-align: center; padding: var(--spacing-xl) var(--spacing-md); background: #fff; border: 1px solid var(--color-card-border); border-radius: var(--radius-lg); }
    .finished__icon { color: var(--color-success); }
    .finished__title { margin: 8px 0 4px; font-size: 1.75rem; }
    .finished__text { font-size: 1.0625rem; }
    .finished__form { max-width: 520px; margin: 0 auto; text-align: left; }
    .finished__actions { display: flex; flex-wrap: wrap; justify-content: center; gap: 8px; }
    .finished__form .form-control { flex: 1; min-width: 200px; }
    .finished__back { display: inline-block; margin-top: var(--spacing-md); }
  `]
})
export class CourseCompleteComponent {
  private auth = inject(AuthService);
  private certificates = inject(CertificateService);
  private i18n = inject(I18nService);

  courseTitle = input.required<string>();
  enrollmentId = input.required<number>();
  certificate = input<CertificateStatus | null>(null);
  next = input<NextCourseOffer | null>(null);
  nextCourseId = input<number | null>(null);

  private issued = signal<string | null>(null);
  code = computed(() => this.issued() ?? this.certificate()?.code ?? null);
  typed = signal<string | null>(null);
  name = computed(() => this.typed() ?? this.auth.currentUser()?.name ?? '');
  issuing = signal(false);
  private failure = signal<unknown>(null);

  constructor() {
    toastFrom(() => this.failure() ? this.i18n.errorMessage(this.failure(), 'student.certificateError') : '');
  }

  pdfUrl(code: string): string { return this.certificates.pdfUrl(code); }
  verificationUrl(code: string): string { return this.certificates.verificationUrl(code); }

  issue(): void {
    const name = this.name().trim();
    if (!name || this.issuing()) return;
    this.issuing.set(true);
    this.failure.set(null);
    this.certificates.issue(this.enrollmentId(), name).subscribe({
      next: certificate => { this.issued.set(certificate.code); this.issuing.set(false); },
      error: error => { this.failure.set(error); this.issuing.set(false); }
    });
  }
}
