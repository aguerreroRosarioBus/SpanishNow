/** Curso que se está comprando en Hotmart: al volver a /checkout/thanks se espera a que llegue la confirmación. */
const KEY = 'pendingCoursePurchase';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

export function rememberPendingPurchase(courseId: number): void {
  try { localStorage.setItem(KEY, JSON.stringify({ courseId, at: Date.now() })); } catch { /* sin almacenamiento: se muestra «Ir a mis cursos» */ }
}

export function pendingPurchaseCourse(): number | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { courseId?: unknown; at?: unknown } | null;
    if (!value || typeof value.courseId !== 'number' || typeof value.at !== 'number' || Date.now() - value.at > MAX_AGE_MS) return null;
    return value.courseId;
  } catch { return null; }
}

export function forgetPendingPurchase(): void {
  try { localStorage.removeItem(KEY); } catch { /* nada que borrar */ }
}
