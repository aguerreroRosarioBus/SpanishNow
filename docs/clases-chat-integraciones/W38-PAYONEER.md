# W38 · Pagar paquetes con Payoneer

Payoneer se suma a Hotmart para los **paquetes de clases**; los cursos siguen solo en Hotmart. La plataforma no se conecta con Payoneer: la docente comparte su link de pago y confirma cuando le llega el dinero. Aprobado por Andrés el 31/12/2026.

## Cómo funciona

1. La docente toca **Paquetes → Payoneer → Usar Payoneer**. Viene apagado.
2. Ella decide cómo se paga: **Hotmart**, **Payoneer** o **Que elija el alumno**. Lo elige en cada oferta que envía y en cada paquete, para quienes compran desde el enlace de compra o la landing. Si entra Payoneer, el link de pago es obligatorio: sin él no se envía la oferta ni se guarda el paquete.
3. El alumno ve solo lo que ella eligió. Con Payoneer abre el link, paga y toca **Ya pagué**. Esto no acredita nada: avisa a la docente por correo.
4. La docente entra a **Ventas**, toca **Recibí el pago** y confirma el monto. Recién ahí se acreditan las clases. Con **No lo recibí** el alumno vuelve a ver el link.

## Reglas

- Solo la docente de la venta puede confirmar. Confirmar dos veces acredita una sola vez y queda registrado quién lo hizo.
- El link tiene que ser `https` y de `payoneer.com`. Solo lo ven el comprador y la docente.
- El link de un paquete se guarda para un precio. Si el precio cambia, el paquete se paga en Hotmart hasta guardar otro link.
- La oferta arranca con lo guardado en su paquete y la docente puede cambiarlo. Cambiar el paquete después no modifica las ofertas que ella ya envió.
- Si un link falla, la docente lo cambia desde **Ventas** mientras el alumno no avisó que pagó.
- Mientras no avisó que pagó, el alumno puede cambiar de medio, si la docente lo dejó elegir. Después de avisar, no: podría pagar dos veces. Un pago avisado tampoco vence ni se puede cancelar hasta que la docente responda.
- Un pago de Payoneer que se había cerrado se puede confirmar después desde **Ventas**, si la oferta no se pagó por otra vía.
- Dejar de usar Payoneer no corta los pagos empezados ni las ofertas ya enviadas.
- **Devoluciones:** el pedido se aprueba en **Pagos de clases** y la docente recibe un correo. El dinero se devuelve en Payoneer; después se toca **Registrar devolución hecha en Payoneer**, que quita las clases que quedan.

## Contrato

- Migración `20270101000000-add-payoneer-payments.js`, aditiva. Volver atrás se rechaza si ya hay ventas con Payoneer.
- `PATCH /api/teacher/class-settings` `{payoneerEnabled}`
- `PUT /api/teacher/class-packages/:id/payment` `{paymentMethod, payoneerUrl, version}`
- `POST /api/conversations/:id/offers` y `POST /api/class-offers/:id/replace` aceptan `paymentMethod: 'hotmart' | 'payoneer' | 'both'` y `payoneerUrl`; sin ellos, Hotmart.
- `POST /api/class-offers/:id/checkout` acepta `method: 'hotmart' | 'payoneer'`, dentro de lo que permite la oferta; sin `method` se usa el medio fijado o, si puede elegir, Hotmart.
- La oferta y la página pública del paquete informan `paymentMethod`, nunca el link.
- `POST /api/class-offers/:id/checkout/reported`
- `POST /api/teacher/class-sales/:orderId/payoneer-link` `{url}`, `/payoneer-confirm`, `/payoneer-not-received`
- `GET /api/teacher/class-sales` suma `waiting` y `canConfirm`.
- Errores: `payment_method_unavailable`, `payoneer_payment_reported`. Estado de devolución: `manual_payoneer`.

## Prueba sin cobros reales

Con `PAYMENTS_FAKE=1` y sin `OUTBOX_WORKER`: activar Payoneer, enviar una oferta con un link ficticio de `payoneer.com` (sin abrirlo), tocar **Ya pagué** como alumno y después **Recibí el pago** como docente.

## Al publicar

- Correr `npm run db:migrate`. No hacen falta claves ni variables nuevas.
- Para desactivarlo: **Paquetes → Payoneer → Dejar de usar Payoneer**.
- Los textos legales publicados hablan solo de Hotmart en dos lugares y conviene actualizarlos antes de activarlo:
  - **Política de devoluciones:** dice que la devolución la procesa Hotmart. Texto sugerido: «Si pagaste con Payoneer, la devolución la hace tu docente por Payoneer y tu compra muestra cuándo quedó registrada».
  - **Política de privacidad:** nombra solo a Hotmart para los pagos. Texto sugerido: sumar «Payoneer (pagos de paquetes, si eliges ese medio)».
