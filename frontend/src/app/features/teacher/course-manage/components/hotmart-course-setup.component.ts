import { Component, OnInit, inject, input, signal } from '@angular/core';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { HotmartReviewer, HotmartService } from '../../../../core/services/hotmart.service';

interface Row { id: string; label: string; value: string }

/** Paso 1: lo que Hotmart pide al crear el producto, listo para copiar. */
@Component({
  selector: 'app-hotmart-course-setup',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <p class="small mb-2">{{ 'teacherManage.courseEdit.createHelp' | t }}</p>
    <a class="btn btn-sm btn-outline-secondary text-wrap mb-3" href="https://app.hotmart.com/products/producer"
       target="_blank" rel="noopener noreferrer">{{ 'teacherManage.courseEdit.createOpen' | t }}</a>
    @for (row of rows(); track row.id) {
      <div class="mb-2">
        <label class="form-label small mb-1" [for]="row.id">{{ row.label | t }}</label>
        <div class="input-group input-group-sm">
          <input #field class="form-control" [id]="row.id" [value]="row.value" readonly />
          <button type="button" class="btn btn-secondary" [attr.data-copy]="row.id" (click)="copy(field)">
            {{ (copied() === row.id ? 'teacherManage.courseEdit.copied' : 'teacherManage.courseEdit.copy') | t }}
          </button>
        </div>
      </div>
    }
    @if (failed()) { <p class="small text-danger" role="alert">{{ 'teacherManage.courseEdit.reviewerError' | t }}</p> }
    @if (manualCopy()) { <p class="small" role="status">{{ 'teacherManage.courseEdit.copyError' | t }}</p> }
    <p class="form-text mb-0">{{ 'teacherManage.courseEdit.createAsks' | t }}</p>
  `
})
export class HotmartCourseSetupComponent implements OnInit {
  private readonly api = inject(HotmartService);
  readonly courseId = input.required<number>();
  readonly title = input('');
  readonly reviewer = signal<HotmartReviewer | null>(null);
  readonly failed = signal(false);
  readonly copied = signal('');
  readonly manualCopy = signal(false);

  ngOnInit(): void {
    this.api.reviewer().subscribe({ next: value => this.reviewer.set(value), error: () => this.failed.set(true) });
  }

  rows(): Row[] {
    const origin = window.location.origin;
    const who = this.reviewer();
    return [
      { id: 'hotmartCopyName', label: 'teacherManage.courseEdit.copyName', value: this.title() },
      { id: 'hotmartCopyLink', label: 'teacherManage.courseEdit.copyCourseLink', value: `${origin}/student/course/${this.courseId()}/play` },
      ...(who ? [
        { id: 'hotmartCopyUser', label: 'teacherManage.courseEdit.copyUser', value: who.email },
        { id: 'hotmartCopyPassword', label: 'teacherManage.courseEdit.copyPassword', value: who.password }
      ] : []),
      { id: 'hotmartCopyThanks', label: 'teacherManage.courseEdit.copyThanks', value: `${origin}/checkout/thanks` }
    ];
  }

  async copy(input: HTMLInputElement): Promise<void> {
    this.manualCopy.set(false);
    try {
      await navigator.clipboard.writeText(input.value);
      this.copied.set(input.id);
    } catch {
      input.focus();
      input.select();
      this.manualCopy.set(true);
    }
  }
}
