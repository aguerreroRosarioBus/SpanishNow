# W36 · Venta de clases individuales mediante enlace

## Para la docente

1. En Paquetes, crea o revisa las dos opciones individuales. Define cuatro sesiones de 30 minutos por USD 65 en total y cuatro de 50 minutos por USD 100 en total. Comprueba que cada precio coincida con su oferta de Hotmart.
2. Activa los paquetes y las ventas. Usa **Copiar enlace de compra** en cada tarjeta. Si el navegador bloquea el portapapeles, selecciona el texto que aparece debajo del botón.
3. Comparte el enlace de SpanishNow. Cada alumno verá el paquete vigente y podrá registrarse o iniciar sesión antes de revisar las condiciones y pagar. El enlace funciona con varios alumnos. Pausar o archivar el paquete impide nuevas ofertas desde el enlace.

El precio y la vigencia dependen del catálogo. Los cambios se reflejan en el mismo enlace. Las compras y ofertas privadas anteriores conservan sus condiciones. Los grupos siguen usando invitaciones privadas. La [prueba de pago y reembolso de Hotmart](https://github.com/aguerreroRosarioBus/SpanishNow/issues/58#issuecomment-6444301522) quedó registrada el 27/10/2026.

## Integración y despliegue

- Instalar las dependencias del backend y ejecutar `npm run db:migrate` antes de desplegar la interfaz. La migración añade `google_identities`, con una identidad por usuario. Mantener la configuración de ventas y `FEATURE_CLASS_PACKAGES=1`.
- Para Google Identity Services, autorizar el origen exacto del frontend en **Orígenes autorizados de JavaScript** del cliente web de Google Cloud. Usar `GOOGLE_SIGN_IN_CLIENT_ID` o el cliente web existente de `GOOGLE_OAUTH_CLIENT_ID`. Sin ambos, el botón se oculta. El acceso de alumnos no pide permisos de Calendar. Consultar la [configuración de Google](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) y la [verificación del token](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token).
- `GET /api/auth/google` entrega el identificador público. `POST /api/auth/google` verifica el token en el servidor y devuelve la sesión normal. El alta exige confirmación y los términos vigentes. La primera vinculación de una cuenta existente exige contraseña. Docentes, usuarios con permisos administrativos y cuentas de prueba mantienen su acceso anterior.
- `/p/:id` usa `GET /api/public/class-packages/:id`. La URL contiene el identificador de plantilla. `POST /api/class-packages/:id/claim` requiere sesión de alumno y la versión vista. Si cambió, hay que volver a cargar. La operación abre el hilo privado de la compra aun con consultas generales desactivadas. Conserva bloqueos y límites del chat.
- El bloqueo de conversación serializa la búsqueda de una oferta abierta para esa versión y comprador. La pantalla privada utiliza el checkout, seguimiento y acreditación por evento ya existentes. Consultar las órdenes en Gestión comercial ante una incidencia.
- Para detener nuevas ventas, pausar el paquete. Para revertir el código, desplegar la versión anterior conservando la tabla de identidades. Eliminarla perdería los vínculos con Google. Las cuentas nuevas pueden establecer una contraseña mediante recuperación.

## Prueba sin cobros reales

Con proveedores simulados, abrir el enlace en dos pestañas, registrarse, revisar el precio y confirmar la compra simulada. Comprobar cuatro clases disponibles. Repetir con otro alumno y verificar que no pueda leer la primera oferta. Probar la pausa. Los tests de Google sustituyen la verificación remota y el botón por dobles de prueba.
