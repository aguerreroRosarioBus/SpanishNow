# W38 · Pagar paquetes con Payoneer

Payoneer se suma a Hotmart para los **paquetes de clases**; los cursos siguen solo en Hotmart. La plataforma no se conecta con Payoneer: la docente comparte su link de pago y confirma cuando le llega el dinero. Aprobado por Andrés el 31/12/2026.

## Cómo funciona

1. La docente toca **Paquetes → Payoneer → Aceptar Payoneer**. Viene apagado.
2. El alumno elige Hotmart o Payoneer al pagar.
3. Si el paquete tiene un link fijo guardado para ese precio, lo ve al instante. Si no, la docente recibe un correo y envía el link desde **Ventas**; el alumno recibe otro correo.
4. El alumno paga y toca **Ya pagué**. Esto no acredita nada: avisa a la docente.
5. La docente toca **Recibí el pago** y confirma el monto. Recién ahí se acreditan las clases. Con **No lo recibí** el alumno vuelve a ver el link.

## Reglas

- Solo la docente de la venta puede confirmar. Confirmar dos veces acredita una sola vez y queda registrado quién lo hizo.
- El link tiene que ser `https` y de `payoneer.com`. Solo lo ven el comprador y la docente.
- El link fijo se guarda para un precio. Si el precio cambia, deja de usarse hasta guardar otro.
- Mientras no avisó que pagó, el alumno puede cambiar de medio. Después de avisar, no: podría pagar dos veces. Un pago avisado tampoco vence ni se puede cancelar hasta que la docente responda.
- Un pago de Payoneer que se había cerrado se puede confirmar después desde **Ventas**, si la oferta no se pagó por otra vía.
- Dejar de aceptar Payoneer no corta los pagos ya empezados.
- **Devoluciones:** el pedido se aprueba en **Pagos de clases** y la docente recibe un correo. El dinero se devuelve en Payoneer; después se toca **Registrar devolución hecha en Payoneer**, que quita las clases que quedan.

## Contrato

- Migración `20270101000000-add-payoneer-payments.js`, aditiva. Volver atrás se rechaza si ya hay ventas con Payoneer.
- `PATCH /api/teacher/class-settings` `{payoneerEnabled}`
- `PUT /api/teacher/class-packages/:id/payoneer` `{url|null, version}`
- `POST /api/class-offers/:id/checkout` acepta `method: 'hotmart' | 'payoneer'`; sin `method` sigue siendo Hotmart.
- `POST /api/class-offers/:id/checkout/reported`
- `POST /api/teacher/class-sales/:orderId/payoneer-link` `{url}`, `/payoneer-confirm`, `/payoneer-not-received`
- `GET /api/teacher/class-sales` suma `waiting` y `canConfirm`.
- Errores: `payoneer_unavailable`, `payoneer_payment_reported`. Estado de devolución: `manual_payoneer`.

## Prueba sin cobros reales

Con `PAYMENTS_FAKE=1` y sin `OUTBOX_WORKER`: activar Payoneer, elegirlo como alumno, enviar desde **Ventas** un link ficticio de `payoneer.com` (sin abrirlo), tocar **Ya pagué** y después **Recibí el pago**.

## Al publicar

- Correr `npm run db:migrate`. No hacen falta claves ni variables nuevas.
- Para desactivarlo: **Paquetes → Payoneer → Dejar de aceptar Payoneer**.
- Los textos legales publicados hablan solo de Hotmart en dos lugares y conviene actualizarlos antes de activarlo:
  - **Política de devoluciones:** dice que la devolución la procesa Hotmart. Texto sugerido: «Si pagaste con Payoneer, la devolución la hace tu docente por Payoneer y tu compra muestra cuándo quedó registrada».
  - **Política de privacidad:** nombra solo a Hotmart para los pagos. Texto sugerido: sumar «Payoneer (pagos de paquetes, si eliges ese medio)».
