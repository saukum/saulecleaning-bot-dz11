// Работа с датами по времени Алматы (UTC+5). Даты хранятся строками «YYYY-MM-DD».
import { TZ_OFFSET_HOURS } from "./config.js";

export const WEEKDAYS = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"];
const WEEKDAYS_FULL = ["понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье"];
const MONTHS = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];

const pad = (n) => String(n).padStart(2, "0");

/** «Сейчас» по Алматы: объект Date, у которого UTC-поля равны местному времени. */
export function nowLocal() {
  return new Date(Date.now() + TZ_OFFSET_HOURS * 3600 * 1000);
}

/** Сегодняшняя дата по Алматы как «YYYY-MM-DD». */
export function todayIso() {
  return nowLocal().toISOString().slice(0, 10);
}

/** Строка «YYYY-MM-DD» -> Date (полночь UTC) или null, если даты не существует. */
export function parseIso(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === iso ? d : null;
}

export function addDays(iso, days) {
  const d = parseIso(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Индекс дня недели: 0 = понедельник. */
export function weekdayIndex(iso) {
  return (parseIso(iso).getUTCDay() + 6) % 7;
}

/** '2026-11-25' -> '25.11.2026 (ср)' */
export function fmtDate(iso) {
  const [y, m, d] = iso.split("-");
  return `${d}.${m}.${y} (${WEEKDAYS[weekdayIndex(iso)]})`;
}

/** '2026-11-25' -> '25.11' */
export function fmtShort(iso) {
  const [, m, d] = iso.split("-");
  return `${d}.${m}`;
}

/** Сегодняшняя дата для промпта: «25 ноября 2026 г., среда». */
export function todayText() {
  const iso = todayIso();
  const [y, m, d] = iso.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y} г., ${WEEKDAYS_FULL[weekdayIndex(iso)]}`;
}

/** Прошло ли время начала слота «HH:MM» выбранной даты. */
export function slotPassed(dateIso, slot) {
  const now = nowLocal();
  const today = now.toISOString().slice(0, 10);
  if (dateIso < today) return true;
  if (dateIso > today) return false;
  const [h, min] = slot.split(":").map(Number);
  return h * 60 + min <= now.getUTCHours() * 60 + now.getUTCMinutes();
}

export { pad };

/** '2026-11-28' -> '28.11 (сб)' */
export function fmtShortWd(iso) {
  return `${fmtShort(iso)} (${WEEKDAYS[weekdayIndex(iso)]})`;
}
