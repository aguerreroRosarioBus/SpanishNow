import { I18nService } from '../../../../core/i18n/i18n.service';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { Component, computed, inject, viewChild } from '@angular/core';
import { Router } from '@angular/router';
import { IconComponent } from '../../../../shared/components/icon/icon.component';
import { unitDisplayTitle } from '../../../../shared/utils/unit-title';
import { LessonNavigationStore } from '../lesson-navigation.store';
import { LessonSessionStore } from '../lesson-session.store';
import { LessonBlockComponent } from './lesson-block.component';
import { FullStoryBlockComponent } from './full-story-block.component';
import { ReinforcementsComponent } from './reinforcements.component';
import { NextCourseCardComponent } from '../../../../shared/components/next-course-card/next-course-card.component';
import { VideoEmbedComponent } from '../../../../shared/components/video-embed/video-embed.component';
import { LessonCommentsComponent } from '../../../../shared/components/lesson-comments/lesson-comments.component';
import { MaterialsListComponent } from '../../../../shared/components/materials-list/materials-list.component';
import { toastFrom } from '../../../../core/services/toast.service';

const BLOCK_LABELS: Record<string, string> = {
  expression: 'player.expression',
  keyframe: 'player.story',
  question: 'player.question',
  full_story: 'player.fullReading'
};

/** Tarjeta de la lección: título, barra de pasos, paso actual y el único par Anterior/Continuar. */
@Component({
  selector: 'app-lesson-view',
  standalone: true,
  imports: [TranslatePipe, IconComponent, LessonBlockComponent, FullStoryBlockComponent, ReinforcementsComponent, VideoEmbedComponent, MaterialsListComponent, NextCourseCardComponent, LessonCommentsComponent],
  templateUrl: './lesson-view.component.html',
  styleUrl: './lesson-view.component.scss'
})
export class LessonViewComponent {
  constructor() { toastFrom(() => this.session.visibleError()); }
  i18n = inject(I18nService);
  session = inject(LessonSessionStore);
  nav = inject(LessonNavigationStore);
  private router = inject(Router);

  reinforcements = viewChild(ReinforcementsComponent);
  /** Refuerzo que sigue pendiente cuando ya se terminó la narración (los refuerzos son recomendados, no obligatorios). */
  pendingReinforcement = computed(() => this.isLast() && this.session.narrativeCompleted() ? this.reinforcements()?.nextPending() ?? null : null);

  blockLabel(type: string): string {
    return this.i18n.t(BLOCK_LABELS[type] ?? 'player.reinforcement');
  }

  unitTitle = computed(() => unitDisplayTitle(this.nav.currentUnit()?.title));
  /** Posición de la historia entre las historias de la unidad (sin contar bienvenida ni quiz). */
  storyPosition = computed(() => this.nav.storyItems().findIndex(item => item.id === this.nav.currentItem()?.id) + 1);
  /** Video de la historia (viene del detalle del curso, no de la lección publicada). */
  videoUrl = computed(() => this.nav.currentItem()?.story?.videoUrl ?? null);
  storyMaterials = computed(() => this.nav.currentItem()?.story?.materials ?? []);
  unitMaterials = computed(() => this.nav.currentUnit()?.materials ?? []);
  isLast = computed(() => this.session.currentBlockIndex() === this.session.activeBlocks().length - 1);
  percent = computed(() => {
    if (this.session.narrativeCompleted()) return 100;
    const total = this.session.activeBlocks().length;
    return total ? Math.round((Math.max(0, this.session.currentBlockIndex()) / total) * 100) : 0;
  });
  /** Etiqueta del botón principal según el punto de la lección. */
  nextLabel = computed(() => {
    if (this.session.questionPending()) return this.i18n.t('player.check');
    if (!this.isLast()) return this.i18n.t('player.continue');
    if (!this.session.narrativeCompleted()) return this.i18n.t('player.completeReading');
    const after = this.nav.afterLesson();
    if (after === 'courses' && this.nav.courseFinished()) return this.i18n.t('player.finishCourse');
    return after === 'story' ? this.i18n.t('player.nextStory') : after === 'quiz' ? this.i18n.t('player.takeQuiz') : after === 'unit' ? this.i18n.t('player.nextUnitButton') : this.i18n.t('player.backCourses');
  });

  practiceNext(): void {
    const block = this.pendingReinforcement();
    if (block) this.reinforcements()?.open(block);
  }

  practiceLabel(): string {
    const block = this.pendingReinforcement();
    return block ? this.i18n.t('player.practiceNext', { name: this.reinforcements()!.label(block) }) : '';
  }

  next(): void {
    if (this.session.questionPending()) { this.session.submitAnswer(); return; }
    if (this.session.questionNeedsAnswer()) return;
    if (!this.isLast()) { this.session.goToBlock(1); return; }
    if (!this.session.narrativeCompleted()) { this.session.completeNarrative(); return; }
    const after = this.nav.afterLesson();
    if (after === 'story' || after === 'quiz') this.nav.goToNext();
    else if (after === 'unit') this.nav.goToNextUnit();
    else if (this.nav.courseFinished()) this.nav.celebrate(() => this.router.navigate(['/student/dashboard']));
    else this.router.navigate(['/student/dashboard']);
  }
}
