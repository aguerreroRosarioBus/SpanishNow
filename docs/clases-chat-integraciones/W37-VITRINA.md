# W37 · Compra de paquetes, relojes de clases y conexión con la landing

La vitrina es la landing (`spanishnow.ar`); la plataforma no tiene página comercial por docente. La relación es funcional: la landing lee de la plataforma los precios, los enlaces de compra y la pausa. Cada sitio conserva su estilo.

## Qué cambia para cada uno

- **Alumno.** Página de compra con foto, qué incluye y precio a la vista; pago con el total y las condiciones completas en un desplegable; bienvenida al confirmarse el pago, con el paso siguiente. En **Mis paquetes** hay un reloj por clase: la porción pintada es lo que dura y el dibujo dice si está usada, reservada o por agendar.
- **Docente.** **Ventas** abre con los totales confirmados por moneda, antes de comisiones. **Paquetes vendidos** muestra una barra por clase. Una oferta enviada dice para quién es, en qué paso está (enviada, pago, clases en la cuenta) y qué se puede hacer con ella. En **Paquetes → Tu foto y tu página** sube su foto y guarda la dirección de la página con todos sus paquetes.
- **Pausa.** Un enlace de compra con las ventas en pausa lo explica y lleva a la página del docente, donde está la lista de espera.

El buscador y el filtro de paquetes aparecen desde 2 paquetes, para el alumno y para la docente (decisión de Andrés).

La docente propone los horarios y el alumno los acepta (regla vigente de la agenda). Por eso el botón principal es «Coordinar una clase» y abre el chat.

## Integración

- Migración `20261231000000-add-teacher-storefront-fields.js`: `photoUrl` y `websiteUrl` en `teacher_class_settings`, ambas opcionales. Es aditiva.
- La foto usa el almacenamiento público ya configurado para medios. Acepta JPG, PNG o WebP de hasta 5 MB y comprueba el contenido, no la extensión.
- `GET /api/public/teachers/:id/class-packages` se puede leer desde cualquier sitio, sin credenciales y sin caché. En pausa devuelve los paquetes con `salesPaused: true`.
- La landing vive en su propio repositorio. Lee el catálogo al compilar y otra vez al abrir la página. Si la plataforma no responde, conserva los precios publicados.

## Orden de publicación

1. Publicar la plataforma con `npm run db:migrate`.
2. Cargar los precios acordados en el catálogo y en la oferta de Hotmart de cada paquete. Tienen que coincidir.
3. La docente sube su foto y guarda `https://spanishnow.ar/packages/` en **Tu foto y tu página**.
4. Publicar la landing. Antes del paso 1, los botones de compra no tendrían destino.

## Prueba sin cobros reales

Con proveedores simulados: abrir `/p/:id`, crear la cuenta, aceptar las condiciones, simular el pago y comprobar la bienvenida, los relojes y la venta en la pestaña de la docente. Pausar las ventas y abrir otra vez el enlace.

Para volver atrás, desplegar la versión anterior; las dos columnas pueden quedar.
