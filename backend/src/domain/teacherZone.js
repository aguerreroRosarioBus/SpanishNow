// Días y meses «de la docente»: su zona horaria, o Argentina si no la eligió. La usan las ventas y la apertura de unidades.
const { Temporal } = require('@js-temporal/polyfill');
const { isTimeZone } = require('./classTime');

const DEFAULT_ZONE = 'America/Argentina/Buenos_Aires';

const zoneOf = user => (user && isTimeZone(user.timeZone) ? user.timeZone : DEFAULT_ZONE);
const plainDate = date => Temporal.PlainDate.from(date, { overflow: 'reject' });
const zoned = (instant, zone) => Temporal.Instant.fromEpochMilliseconds(new Date(instant).getTime()).toZonedDateTimeISO(zone);

/** Instante en que empieza el día 'YYYY-MM-DD' en la zona. Lanza RangeError si la fecha no existe. */
const startOfDay = (date, zone) => new Date(plainDate(date).toZonedDateTime(zone).epochMilliseconds);
const addDays = (date, days) => plainDate(date).add({ days }).toString();
/** 'YYYY-MM-DD' del instante en la zona. */
const dayIn = (instant, zone) => zoned(instant, zone).toPlainDate().toString();
/** '2026-12-31T22:00:00-03:00' */
const localIso = (instant, zone) => zoned(instant, zone).toString({ timeZoneName: 'never', smallestUnit: 'second' });
/** Primer día del mes, `months` meses antes del de `date`. */
const firstDayMonthsBefore = (date, months) => plainDate(date).subtract({ months }).with({ day: 1 }).toString();

module.exports = { DEFAULT_ZONE, zoneOf, startOfDay, addDays, dayIn, localIso, firstDayMonthsBefore };
