# W39 · Agenda de la docente: semana, horario y clases por fuera

La docente tiene tres vistas en `/schedule?view=`: `week` (por defecto), `hours` y `list` (la lista de siempre). El alumno conserva la lista. Es privada: no hay disponibilidad pública ni reserva automática (D02).

## Qué guarda
| Dónde | Qué |
| --- | --- |
| `teacher_class_settings` | `weeklyHours` (`{ "1": [["16:00","21:00"]] }`, 1 = lunes, hora de la docente; `null` = sin configurar), `daysOff`, `offerMinutes`. La pausa es `sessionBufferMinutes`, la misma de Paquetes y ventas. |
| `teacher_student_zones` | Zona que la docente anota para un alumno. Vale solo en su agenda; la cuenta del alumno no cambia. |
| `teacher_agenda_entries` | Clases por fuera (`class`) y ratos ocupados (`busy`), puntuales o semanales. No cobran, no descuentan saldo y no avisan a nadie. |

## Reglas
- **Semanales (TZ-15):** se guarda la hora de pared en `anchorZone`. Con la zona del alumno, él conserva su hora y se corre la docente; con la de la docente, al revés. Antes de guardar se ve cómo queda tras el próximo cambio de hora.
- Cambiar o quitar una semanal pide alcance: solo esa fecha o esa y las siguientes. Las anteriores no se reescriben.
- Proponer una clase sobre algo anotado responde `409 schedule_conflict` con `reason: agenda_entry`. Aceptar no lo revisa: el choque se ve en rojo en la semana.
- El horario solo define lugares libres y avisos; la docente puede agendar fuera de él.
- Google Calendar no se muestra en la semana: puede tener eventos viejos. Si al aceptar una clase Google marca ocupado, se confirma igual y la docente ve un aviso que puede descartar. El alumno no se entera. Si Google falla o la conexión venció, la clase también se confirma, sin ese aviso; su evento se crea al reconectar.

## API (`/api/agenda`, solo docentes, sin suplantación)
`GET /?from&to` (hasta 42 días) · `PUT /hours` · `PUT /students/:id/time-zone` (`null` la quita) · `POST /sessions/:id/google-seen` · `POST /entries` · `PUT /entries/:id` (`{ date, scope, entry }`) · `POST /entries/:id/remove` (`{ date, scope }`).

## Pendiente
Clases semanales de la plataforma (con paquete) y próxima clase en el inicio.
