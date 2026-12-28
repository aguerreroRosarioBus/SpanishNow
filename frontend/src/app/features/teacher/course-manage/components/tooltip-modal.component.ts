import { ModalFocusDirective } from '../../../../shared/directives/modal-focus.directive';
import { Component, input, output } from '@angular/core';
import { TranslatePipe } from '../../../../core/i18n/translate.pipe';
import { TooltipEditorComponent } from '../../../../shared/components/tooltip-editor/tooltip-editor.component';

/** Gestión de tooltips de una historia o de una pregunta. */
@Component({
  selector: 'app-tooltip-modal',
  standalone: true,
  imports: [ModalFocusDirective, TooltipEditorComponent, TranslatePipe],
  templateUrl: './tooltip-modal.component.html'
})
export class TooltipModalComponent {
  title = input.required<string>();
  targetType = input.required<'story' | 'question'>();
  targetId = input.required<number>();
  text = input.required<string>();
  closed = output<void>();
}
