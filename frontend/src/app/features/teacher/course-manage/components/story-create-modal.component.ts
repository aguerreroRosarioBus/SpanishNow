import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { Component, inject, input, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { StoryService } from '../../../../core/services/story.service';
import { ToastService } from '../../../../core/services/toast.service';
import { I18nService } from '../../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { AudioInputComponent } from '../audio/audio-input.component';
import { CourseManageStore } from '../course-manage.store';

/** Nueva historia (solo título) con audios lento y normal opcionales (subidos o grabados). */
@Component({
  selector: 'app-story-create-modal',
  standalone: true,
  imports: [ModalFocusDirective, CommonModule, ReactiveFormsModule, AudioInputComponent, TranslatePipe],
  templateUrl: './story-create-modal.component.html'
})
export class StoryCreateModalComponent {
  private store = inject(CourseManageStore);
  private storyService = inject(StoryService);
  private toast = inject(ToastService);
  private i18n = inject(I18nService);

  unitId = input.required<number>();
  slow = viewChild.required<AudioInputComponent>('slow');
  normal = viewChild.required<AudioInputComponent>('normal');

  form = inject(FormBuilder).group({
    title: ['', [Validators.required, Validators.minLength(3)]]
  });

  close(): void { this.store.close(); }

  save(): void {
    if (this.form.invalid) return;
    const formData = new FormData();
    formData.append('unitId', this.unitId().toString());
    formData.append('title', this.form.value.title!);
    const slow = this.slow().getFile();
    const normal = this.normal().getFile();
    if (slow) formData.append('audioSlow', slow);
    if (normal) formData.append('audioNormal', normal);

    this.storyService.createStory(formData).subscribe({
      next: story => {
        this.store.addStory(this.unitId(), story);
        // La historia nace solo con título: se abre el compositor para escribirla sobre la marcha.
        const unit = this.store.units().find(u => u.id === this.unitId());
        if (unit) this.store.open({ kind: 'composer', story, unit });
        else this.close();
      },
      error: error => {
        console.error('Error creating story:', error);
        this.toast.error(this.i18n.t('teacherManage.storyCreate.error'));
      }
    });
  }
}
