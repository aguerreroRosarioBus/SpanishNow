import { ChangeDetectionStrategy, Component, output } from '@angular/core';
import { TranslatePipe } from '../../../core/i18n/translate.pipe';
import { IconComponent } from '../icon/icon.component';
import { EmptyStateComponent } from '../empty-state/empty-state.component';

/** Una lista que no se pudo cargar. Nunca se muestra como «vacía»: quien pagó creería que perdió su compra. */
@Component({
  selector: 'app-load-error',
  imports: [TranslatePipe, IconComponent, EmptyStateComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <app-empty-state icon="alert-triangle" data-testid="load-error" [title]="'common.loadErrorTitle' | t" [hint]="'common.loadErrorHint' | t">
      <button type="button" class="btn btn-primary" (click)="retry.emit()"><app-icon name="rotate-ccw" [size]="15" />{{ 'common.retryLoad' | t }}</button>
    </app-empty-state>
  `,
})
export class LoadErrorComponent {
  readonly retry = output<void>();
}
