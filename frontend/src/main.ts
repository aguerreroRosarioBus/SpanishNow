import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { App } from './app/app';

// La letra propia antes que el primer dibujo: así el texto no cambia de forma a la vista. Sin red, espera poco y sigue.
const fonts = Promise.all(['600 1rem Poppins', '400 1rem "Nunito Sans"'].map(font => document.fonts?.load(font))).catch(() => undefined);
const limit = new Promise(resolve => setTimeout(resolve, 500));

Promise.race([fonts, limit]).then(() => bootstrapApplication(App, appConfig))
  .catch((err) => console.error(err));
