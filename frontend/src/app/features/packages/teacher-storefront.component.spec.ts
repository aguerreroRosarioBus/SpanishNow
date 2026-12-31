import { TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../core/services/auth.service';
import { ToastService } from '../../core/services/toast.service';
import { I18N_CATALOGS, I18nService } from '../../core/i18n/i18n.service';
import { ClassSettings } from './packages.model';
import { PACKAGE_MESSAGES } from './packages.i18n';
import { PackagesService } from './packages.service';
import { TeacherStorefrontComponent } from './teacher-storefront.component';

const settings = { photoUrl: null, websiteUrl: null } as unknown as ClassSettings;
function render(initial = settings) {
  const saved = { ...settings, photoUrl: 'https://media.example/foto.png' };
  const api = { uploadPhoto: vi.fn((_file: File) => of(saved)), removePhoto: vi.fn(() => of(settings)), website: vi.fn((_url: string) => of(settings)), error: () => 'La foto pesa más de 5 MB.' };
  TestBed.configureTestingModule({ imports: [TeacherStorefrontComponent], providers: [{ provide: I18N_CATALOGS, multi: true, useValue: PACKAGE_MESSAGES },
    { provide: AuthService, useValue: { currentUser: () => ({ name: 'Solange' }) } }, { provide: PackagesService, useValue: api }] });
  TestBed.inject(I18nService).setLocale('es');
  const fixture = TestBed.createComponent(TeacherStorefrontComponent); fixture.componentRef.setInput('settings', initial);
  const changes: ClassSettings[] = []; fixture.componentInstance.changed$.subscribe(value => changes.push(value));
  fixture.detectChanges();
  return { fixture, api, changes, saved, root: fixture.nativeElement as HTMLElement };
}
const pick = (root: HTMLElement) => {
  const input = root.querySelector<HTMLInputElement>('[data-testid=photo-file]')!;
  Object.defineProperty(input, 'files', { value: [new File(['x'], 'foto.png', { type: 'image/png' })], configurable: true });
  input.dispatchEvent(new Event('change'));
};

describe('W37 foto y página del docente', () => {
  it('sin foto muestra la inicial; al elegirla la sube y avisa a la pantalla', () => {
    const { root, api, changes, saved, fixture } = render();
    expect(root.querySelector('app-teacher-photo')!.textContent!.trim()).toBe('S'); expect(root.textContent).not.toContain('Quitar foto');
    pick(root);
    expect(api.uploadPhoto).toHaveBeenCalledTimes(1); expect(changes).toEqual([saved]);
    fixture.componentRef.setInput('settings', saved); fixture.detectChanges();
    expect(root.querySelector('img')!.getAttribute('src')).toBe(saved.photoUrl); expect(root.textContent).toContain('Quitar foto');
  });
  it('si no se pudo subir lo explica y deja volver a intentar', () => {
    const { root, api, changes, fixture } = render(); api.uploadPhoto.mockReturnValueOnce(throwError(() => new Error()) as never);
    pick(root); fixture.detectChanges();
    expect(TestBed.inject(ToastService).getToasts()[0].message).toBe('La foto pesa más de 5 MB.');
    expect(changes).toEqual([]); expect(fixture.componentInstance.busy()).toBe(false);
  });
  it('la página solo se guarda con https y si cambió', () => {
    const { fixture, root, api } = render({ ...settings, websiteUrl: 'https://docente.example/' }); const c = fixture.componentInstance;
    const button = () => root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(button().disabled).toBe(true);
    c.website.set('http://docente.example'); fixture.detectChanges(); expect(button().disabled).toBe(true); expect(root.textContent).toContain('empezando con https://');
    c.website.set(' https://docente.example/paquetes '); fixture.detectChanges(); expect(button().disabled).toBe(false);
    c.saveWebsite(); expect(api.website).toHaveBeenCalledWith('https://docente.example/paquetes');
  });
});
