import { expect, Page } from '@playwright/test';

/** Escribe «AAAA-MM-DD» o «AAAA-MM-DDTHH:mm» en el campo de fecha propio, como lo haría una persona en su idioma. */
export async function fillWhen(page: Page, id: string, value: string) {
  const field = page.locator(`#${id}`);
  const folded = page.locator('details:not([open])').filter({ has: field });
  await field.waitFor({ state: 'attached' });
  if (await folded.count()) await folded.locator('> summary').click();
  const [date, time] = value.split('T'), [y, m, d] = date.split('-');
  const english = (await page.locator('html').getAttribute('lang'))?.startsWith('en');
  await field.fill(english ? `${m}/${d}/${y}` : `${d}/${m}/${y}`);
  if (time) { const clock = page.locator('app-date-field').filter({ has: field }).locator('.time'); await clock.fill(time); await clock.blur(); }
}
/** Día y hora que muestra el campo, en el mismo formato en que se guardan. */
export async function expectWhen(page: Page, id: string, value: string) {
  const [date, time] = value.split('T'), [y, m, d] = date.split('-');
  const english = (await page.locator('html').getAttribute('lang'))?.startsWith('en');
  await expect(page.locator(`#${id}`)).toHaveValue(english ? `${m}/${d}/${y}` : `${d}/${m}/${y}`);
  if (time) await expect(page.locator('app-date-field').filter({ has: page.locator(`#${id}`) }).locator('.time')).toHaveValue(time);
}
/** Busca una zona por su nombre IANA y la elige de la lista. */
export async function pickZone(page: Page, id: string, zone: string) {
  await page.locator(`#${id}`).fill(zone);
  await page.locator('[role=listbox] [role=option], ngb-typeahead-window [role=option]').first().click();
}
/** Abre el panel de la agenda si todavía no está abierto. */
export async function openForm(page: Page) {
  const form = page.getByTestId('schedule-form'), opener = page.getByTestId('open-schedule-form');
  await expect(form.or(opener).first()).toBeVisible();
  if (!await form.count()) await opener.click();
  await expect(form).toBeVisible();
}
/** Botón que envía la propuesta: está al pie del panel, no dentro del formulario. */
export const submitButton = (page: Page, name: string) => page.locator('.pilot-sheet').getByRole('button', { name, exact: true });
/** Próximo domingo de cambio de hora en Nueva York: en marzo falta una hora (02:30) y en noviembre se repite (01:30). */
export function nextNewYorkChange(kind: 'spring' | 'fall'): string {
  for (let year = new Date().getUTCFullYear(); ; year++) {
    const first = new Date(Date.UTC(year, kind === 'spring' ? 2 : 10, 1)), toSunday = (7 - first.getUTCDay()) % 7;
    const day = new Date(first.getTime() + (toSunday + (kind === 'spring' ? 7 : 0)) * 86_400_000);
    if (day.getTime() - Date.now() > 3 * 86_400_000) return day.toISOString().slice(0, 10);
  }
}
