/** Curso que se está comprando en Hotmart: al volver a /checkout/thanks se espera a que llegue la confirmación. */
const KEY = 'pendingCoursePurchase';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** `ref` es la referencia que viaja en el enlace de pago: con ella se le puede preguntar a Hotmart por la compra. */
export function rememberPendingPurchase(courseId: number, ref: string | null = null): void {
  try { localStorage.setItem(KEY, JSON.stringify({ courseId, at: Date.now(), ...(ref ? { ref } : {}) })); } catch { /* sin almacenamiento: se muestra «Ir a mis cursos» */ }
}

function pending(): { courseId: number; ref?: unknown } | null {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? 'null') as { courseId?: unknown; at?: unknown; ref?: unknown } | null;
    if (!value || typeof value.courseId !== 'number' || typeof value.at !== 'number' || Date.now() - value.at > MAX_AGE_MS) return null;
    return value as { courseId: number; ref?: unknown };
  } catch { return null; }
}

export const pendingPurchaseCourse = (): number | null => pending()?.courseId ?? null;

export function pendingPurchaseRef(): string | null {
  const ref = pending()?.ref;
  return typeof ref === 'string' ? ref : null;
}

export function forgetPendingPurchase(): void {
  try { localStorage.removeItem(KEY); } catch { /* nada que borrar */ }
}
