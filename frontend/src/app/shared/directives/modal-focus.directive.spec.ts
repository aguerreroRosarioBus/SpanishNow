import { ReactiveFormsModule, FormGroup, FormControl } from '@angular/forms';
import { I18nService } from '../../core/i18n/i18n.service';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ModalFocusDirective } from './modal-focus.directive';
@Component({standalone:true,imports:[ModalFocusDirective,ReactiveFormsModule],template:`<button id="opener" (click)="open.set(true)">Abrir</button>@if(open()){<section tabindex="-1" appModalFocus (modalDismiss)="open.set(false)"><form [formGroup]="form"><input id="first" formControlName="value"><button id="last" type="button" (click)="open.set(false)">Cerrar</button></form></section>}`})
class Host {open=signal(false);form=new FormGroup({value:new FormControl('')});}
@Component({standalone:true,imports:[ModalFocusDirective],template:`@if(below()){<section tabindex="-1" appModalFocus [modalUnsaved]="unsaved()" (modalDismiss)="below.set(false)"><button>Abajo</button>@if(above()){<section tabindex="-1" appModalFocus (modalDismiss)="above.set(false)"><button>Arriba</button></section>}</section>}`})
class Stacked {below=signal(true);above=signal(false);unsaved=signal(false);}
@Component({standalone:true,imports:[ModalFocusDirective],template:`<div class="dropdown"><button id="toggle" class="dropdown-toggle">Menú</button><button id="item" (click)="open.set(true)">Opción</button></div>@if(open()){<section tabindex="-1" appModalFocus (modalDismiss)="open.set(false)"><button>Cerrar</button></section>}`})
class FromMenu {open=signal(false);}
describe('Ventana con teclado',()=>{
 it('enfoca dentro, contiene Tab/Shift+Tab y restaura el foco al cerrar con Escape',async()=>{
   vi.spyOn(HTMLElement.prototype,'getClientRects').mockReturnValue([{width:20,height:20}] as unknown as DOMRectList);
   const f=TestBed.createComponent(Host);f.detectChanges();const opener=f.nativeElement.querySelector('#opener') as HTMLButtonElement;opener.focus();opener.click();f.detectChanges();await f.whenStable();
   expect(document.activeElement?.id).toBe('first');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,cancelable:true}));expect(document.activeElement?.id).toBe('last');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',cancelable:true}));expect(document.activeElement?.id).toBe('first');
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));f.detectChanges();expect(f.componentInstance.open()).toBe(false);expect(document.activeElement).toBe(opener);vi.restoreAllMocks();
 });
 it('Escape conserva un borrador editado y traduce el aviso sin perder el texto',async()=>{
   const f=TestBed.createComponent(Host);TestBed.inject(I18nService).setLocale('en');f.componentInstance.open.set(true);f.detectChanges();await f.whenStable();
   const input=f.nativeElement.querySelector('#first') as HTMLInputElement;input.value='Título sin guardar';input.dispatchEvent(new Event('input'));f.detectChanges();expect(f.componentInstance.form.dirty).toBe(true);
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));f.detectChanges();expect(f.componentInstance.open()).toBe(true);expect(input.value).toBe('Título sin guardar');expect(f.nativeElement.querySelector('[role=alert]')?.textContent).toContain('unsaved changes');
   TestBed.inject(I18nService).setLocale('es');f.detectChanges();await f.whenStable();expect(f.nativeElement.querySelector('[role=alert]')?.textContent).toContain('cambios sin guardar');
   (f.nativeElement.querySelector('#last') as HTMLButtonElement).click();f.detectChanges();expect(f.componentInstance.open()).toBe(false);localStorage.removeItem('spanishnow.locale');
 });
 it('con dos ventanas encimadas, Escape cierra solo la de arriba',async()=>{
   const f=TestBed.createComponent(Stacked);f.detectChanges();await f.whenStable();f.componentInstance.above.set(true);f.detectChanges();await f.whenStable();
   const escape=()=>{document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));f.detectChanges();};
   escape();expect([f.componentInstance.below(),f.componentInstance.above()]).toEqual([true,false]);
   escape();expect(f.componentInstance.below()).toBe(false);
 });
 it('con trabajo sin guardar fuera de un formulario, Escape avisa y no cierra',async()=>{
   const f=TestBed.createComponent(Stacked);f.componentInstance.unsaved.set(true);f.detectChanges();await f.whenStable();
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));f.detectChanges();
   expect(f.componentInstance.below()).toBe(true);expect(f.nativeElement.querySelector('[role=alert]')).toBeTruthy();
 });
 it('si la abrió una opción de un menú ya cerrado, el foco vuelve al botón del menú',async()=>{
   const f=TestBed.createComponent(FromMenu);f.detectChanges();
   const item=f.nativeElement.querySelector('#item') as HTMLButtonElement;item.focus();item.click();f.detectChanges();await f.whenStable();
   item.disabled=true;
   document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',cancelable:true}));f.detectChanges();
   expect(document.activeElement?.id).toBe('toggle');
 });
});
