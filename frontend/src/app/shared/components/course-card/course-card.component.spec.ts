import { TestBed } from '@angular/core/testing';
import { CourseCardComponent } from './course-card.component';

describe('CourseCardComponent: portada sin imagen', () => {
  it('muestra el título, también si la imagen no carga', () => {
    const fixture = TestBed.createComponent(CourseCardComponent);
    fixture.componentRef.setInput('title', 'Cuentos para empezar');
    fixture.componentRef.setInput('imageUrl', '/rota.png');
    fixture.detectChanges();
    const cover = () => fixture.nativeElement.querySelector('.course-card__cover') as HTMLElement;
    cover().querySelector('img')!.dispatchEvent(new Event('error'));
    fixture.detectChanges();
    expect(cover().textContent!.trim()).toBe('Cuentos para empezar');
  });
});
