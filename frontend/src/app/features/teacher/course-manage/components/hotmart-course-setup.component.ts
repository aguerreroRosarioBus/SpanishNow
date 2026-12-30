import { Component, OnInit, inject, input, signal } from '@angular/core';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { HotmartReviewer, HotmartService } from '../../../../core/services/hotmart.service';

interface Row { id: string; label: string; value: string; note?: string }
interface Step { key: string; rows: Row[] }

/** Paso 1: lo que Hotmart pide al crear el producto, listo para copiar. */
@Component({
  selector: 'app-hotmart-course-setup',
  standalone: true,
  imports: [TranslatePipe],
  template: `
    <p class="small mb-2">{{ 'teacherManage.courseEdit.createHelp' | t }}</p>
    <a class="btn btn-sm btn-outline-secondary text-wrap mb-3" href="https://app.hotmart.com/products/producer"
       target="_blank" rel="noopener noreferrer">{{ 'teacherManage.courseEdit.createOpen' | t }}</a>
    <ol class="small ps-3 mb-0">
      @for (step of steps(); track step.key) {
        <li class="mb-3" [attr.data-create]="step.key">
          <strong class="d-block">{{ 'teacherManage.courseEdit.create.' + step.key | t }}</strong>
          <span class="d-block mb-2">{{ 'teacherManage.courseEdit.create.' + step.key + 'Help' | t }}</span>
          @for (row of step.rows; track row.id) {
            <div class="mb-2">
              <label class="form-label small mb-1" [for]="row.id">{{ row.label | t }}</label>
              <div class="input-group input-group-sm">
                <input #field class="form-control" [id]="row.id" [value]="row.value" readonly
                       [attr.aria-describedby]="row.note ? row.id + 'Note' : null" />
                <button type="button" class="btn btn-secondary" [attr.data-copy]="row.id" (click)="copy(field)">
                  {{ (copied() === row.id ? 'teacherManage.courseEdit.copiedValue' : 'teacherManage.courseEdit.copy') | t }}
                </button>
              </div>
              @if (row.note) { <div class="form-text" [id]="row.id + 'Note'">{{ row.note | t }}</div> }
            </div>
          }
          @if (step.key === 'area' && failed()) {
            <p class="text-danger mb-0" role="alert">{{ 'teacherManage.courseEdit.reviewerError' | t }}</p>
          }
        </li>
      }
    </ol>
    @if (manualCopy()) { <p class="small mb-0" role="status">{{ 'teacherManage.courseEdit.copyError' | t }}</p> }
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

  /** En el orden en que Hotmart los pide, con cada dato junto al paso donde se pega. */
  steps(): Step[] {
    const origin = window.location.origin;
    const who = this.reviewer();
    return [
      { key: 'product', rows: [{ id: 'hotmartCopyName', label: 'teacherManage.courseEdit.copyName', value: this.title() }] },
      { key: 'price', rows: [] },
      { key: 'area', rows: [
        { id: 'hotmartCopyLink', label: 'teacherManage.courseEdit.copyCourseLink', value: `${origin}/student/course/${this.courseId()}/play`,
          note: 'teacherManage.courseEdit.copyCourseLinkNote' },
        ...(who ? [
          { id: 'hotmartCopyUser', label: 'teacherManage.courseEdit.copyUser', value: who.email },
          { id: 'hotmartCopyPassword', label: 'teacherManage.courseEdit.copyPassword', value: who.password,
            note: 'teacherManage.courseEdit.copyPasswordNote' }
        ] : [])
      ] },
      { key: 'thanks', rows: [{ id: 'hotmartCopyThanks', label: 'teacherManage.courseEdit.copyThanks', value: `${origin}/checkout/thanks` }] },
      { key: 'submit', rows: [] }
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
