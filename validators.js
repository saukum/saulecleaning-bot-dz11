// Проверка и нормализация данных заказа. Используется и пошаговым сценарием (кнопки),
// и приёмом заявки через JSON. Каждая функция возвращает нормализованное значение
// или бросает InputError с текстом, который можно показать клиенту.
import * as config from "./config.js";
import { addDays, fmtShort, parseIso, todayIso } from "./dates.js";

export class InputError extends Error {}

const WORD_TO_KEY = [
  [/поддерж|регуляр|обычн|текущ/i, "support"],
  [/генерал|general/i, "general"],
  [/ремонт|renovation/i, "renovation"],
  [/support/i, "support"],
];

const EXTRA_WORDS = [
  [/окн|окон|окош|window/i, "windows"],
  [/холодил|fridge/i, "fridge"],
  [/духов|oven/i, "oven"],
  [/балкон|лоджи|balcony/i, "balcony"],
];

/** Вид уборки: принимает ключ или русское название («генеральная», «после ремонта»). */
export function parseService(value) {
  const text = String(value ?? "").trim();
  if (text in config.CLEANING_TYPES) return text;
  for (const [re, key] of WORD_TO_KEY) if (re.test(text)) return key;
  const names = Object.values(config.CLEANING_TYPES).map((c) => c.name.toLowerCase()).join(", ");
  throw new InputError(`вид уборки «${text}» у нас не предусмотрен. Доступно: ${names}`);
}

/** Дата «YYYY-MM-DD» (или «ДД.ММ[.ГГГГ]»): не в прошлом и не дальше MAX_DAYS_AHEAD. */
export function parseDate(value) {
  const text = String(value ?? "").trim();
  let iso = text;
  const dm = /^(\d{1,2})[./-](\d{1,2})(?:[./-](\d{4}))?$/.exec(text);
  if (dm) {
    const year = dm[3] ?? todayIso().slice(0, 4);
    iso = `${year}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
  }
  if (!parseIso(iso)) throw new InputError(`не удалось понять дату «${text}». Напишите, например: 29.11`);
  const today = todayIso();
  if (iso < today) throw new InputError("эта дата уже прошла. Выберите сегодняшний или будущий день");
  if (iso > addDays(today, config.MAX_DAYS_AHEAD)) {
    throw new InputError(`мы принимаем заказы не более чем на ${config.MAX_DAYS_AHEAD} дней вперёд`);
  }
  return iso;
}

/** Время начала из списка слотов; «12», «12:00», «9» -> «12:00», «09:00». */
export function parseTime(value) {
  const text = String(value ?? "").trim();
  const m = /^(\d{1,2})(?:[:.](\d{2}))?$/.exec(text);
  const normalized = m ? `${m[1].padStart(2, "0")}:${m[2] ?? "00"}` : text;
  if (!config.TIME_SLOTS.includes(normalized)) {
    throw new InputError(`время «${text}» недоступно. Начало уборки: ${config.TIME_SLOTS.join(", ")}`);
  }
  return normalized;
}

/** Площадь целым числом м²: от AREA_MIN до AREA_MAX. */
export function parseArea(value) {
  const m = /^\s*(\d{1,4})(?:[.,]\d+)?\s*(?:м2|м²|m2|кв\.?\s*м\.?)?\s*$/i.exec(String(value ?? ""));
  if (!m) {
    throw new InputError(
      `площадь нужна целым числом в м², от ${config.AREA_MIN} до ${config.AREA_MAX}. Например: 54`,
    );
  }
  const area = Number(m[1]);
  if (area < config.AREA_MIN || area > config.AREA_MAX) {
    throw new InputError(
      `площадь должна быть от ${config.AREA_MIN} до ${config.AREA_MAX} м². ` +
        `Для других помещений позвоните нам: ${config.COMPANY_PHONE}`,
    );
  }
  return area;
}

/** Допуслуги: массив названий или ключей -> массив ключей без повторов. */
export function parseExtras(value) {
  if (value == null || value === "" || value === false) return [];
  const list = Array.isArray(value) ? value : [value];
  const keys = [];
  const unknown = [];
  for (const item of list) {
    const text = String(item).trim();
    if (!text || /^(нет|ничего|не нужн\w*|без)$/i.test(text)) continue;
    const found = text in config.EXTRAS ? text : EXTRA_WORDS.find(([re]) => re.test(text))?.[1];
    if (found) {
      if (!keys.includes(found)) keys.push(found);
    } else {
      unknown.push(text);
    }
  }
  if (unknown.length) {
    const names = Object.values(config.EXTRAS).map((e) => e.name.toLowerCase()).join(", ");
    throw new InputError(`услуги «${unknown.join("», «")}» у нас нет. Дополнительно можно заказать: ${names}`);
  }
  return keys;
}

export function parseName(value) {
  const name = String(value ?? "").trim().split(/\s+/).join(" ");
  if (name.length < 2 || name.length > 50 || !/^[\p{L} '-]+$/u.test(name)) {
    throw new InputError("имя нужно написать буквами, от 2 до 50 символов. Например: Айдар");
  }
  return name;
}

export function parseAddress(value) {
  const address = String(value ?? "").trim().split(/\s+/).join(" ");
  if (address.length < 5 || address.length > 200 || !/\d/.test(address)) {
    throw new InputError("укажите адрес полностью: улица, дом и квартира. Например: пр. Абая 150, кв. 12");
  }
  return address;
}

/** Приводит номер к виду +7XXXXXXXXXX; иначе InputError. */
export function normalizePhone(value) {
  const raw = String(value ?? "").trim();
  const err = new InputError("не похоже на номер телефона. Пример: +7 701 123 45 67");
  if (!/^[\d\s+\-()]{10,20}$/.test(raw)) throw err;
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 11 && "78".includes(digits[0])) return "+7" + digits.slice(1);
  if (digits.length === 10 && digits[0] === "7") return "+7" + digits;
  throw err;
}

/** Слоты, которые нельзя выбрать: занятые и уже прошедшие (для сегодняшнего дня). */
export function unavailableTimes(dateIso, busy, slotPassed) {
  const out = new Set(busy);
  for (const slot of config.TIME_SLOTS) if (slotPassed(dateIso, slot)) out.add(slot);
  return out;
}

export { fmtShort };
