// Заявка, собранная из свободного текста через JSON.
//
// Модель возвращает JSON с полями service, date, time, area, extras, name, address, phone.
// Здесь код проверяет каждое поле, запоминает принятые значения и определяет, чего не хватает.
// Неверные поля сбрасываются и переспрашиваются; верные остаются в черновике.
import * as config from "./config.js";
import * as db from "./db.js";
import { fmtShort, slotPassed } from "./dates.js";
import {
  InputError, normalizePhone, parseAddress, parseArea, parseDate, parseExtras, parseName,
  parseService, parseTime, unavailableTimes,
} from "./validators.js";

export const REQUIRED = ["service", "date", "time", "area", "name", "address", "phone"];

export const FIELD_LABELS = {
  service: "вид уборки",
  date: "дату",
  time: "время",
  area: "площадь (м²)",
  extras: "допуслуги",
  name: "имя",
  address: "адрес",
  phone: "телефон",
};

export const ACCEPTED_LABELS = {
  service: "вид уборки", date: "дата", time: "время", area: "площадь", extras: "допуслуги",
  name: "имя", address: "адрес", phone: "телефон",
};

const PARSERS = {
  service: parseService,
  date: parseDate,
  time: parseTime,
  area: parseArea,
  name: parseName,
  address: parseAddress,
  phone: normalizePhone,
};

const DRAFT_TTL_MS = 60 * 60 * 1000; // черновик, к которому не возвращались час, забываем

export function newDraft() {
  return {
    fields: { service: null, date: null, time: null, area: null, extras: [], name: null, address: null, phone: null },
    updatedAt: Date.now(),
  };
}

export const isExpired = (draft) => Date.now() - draft.updatedAt > DRAFT_TTL_MS;

/** Какие обязательные поля ещё не заполнены. */
export const missingFields = (draft) => REQUIRED.filter((f) => draft.fields[f] == null);

/**
 * Проверяет JSON от модели и обновляет черновик.
 * Принятые значения запоминаются, непринятые поля сбрасываются (их переспросим).
 * @returns {{accepted: string[], errors: {field: string, message: string}[]}}
 */
export function applyExtraction(draft, data) {
  const accepted = [];
  const errors = [];
  const f = draft.fields;

  for (const field of Object.keys(PARSERS)) {
    if (data[field] == null) continue;
    try {
      const value = PARSERS[field](data[field]);
      if (f[field] !== value) accepted.push(field);
      f[field] = value;
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      f[field] = null;
      errors.push({ field, message: err.message });
    }
  }

  // допуслуги складываем с уже выбранными; неизвестные отбрасываем и сообщаем
  if (data.extras != null) {
    const items = Array.isArray(data.extras) ? data.extras : [data.extras];
    for (const item of items) {
      try {
        for (const key of parseExtras([item])) {
          if (!f.extras.includes(key)) {
            f.extras.push(key);
            if (!accepted.includes("extras")) accepted.push("extras");
          }
        }
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
        errors.push({ field: "extras", message: err.message });
      }
    }
  }

  errors.push(...checkSlot(draft));
  draft.updatedAt = Date.now();

  // «Принято» — только поля, которые прошли проверку и сейчас лежат в черновике.
  // Поле с ошибкой (или сброшенное проверкой слота) попадает только в errors.
  const failed = new Set(errors.map((e) => e.field));
  return { accepted: accepted.filter((field) => hasValue(draft, field) && !failed.has(field)), errors };
}

/** Есть ли в черновике настоящее значение поля (не null, не пустая строка, не пустой список). */
export function hasValue(draft, field) {
  const v = draft.fields[field];
  return Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined && v !== "";
}

/** Свободные слоты на дату (если даты ещё нет — все слоты). */
export function freeSlots(dateIso) {
  if (!dateIso) return [...config.TIME_SLOTS];
  const unavailable = unavailableTimes(dateIso, db.busyTimes(dateIso), slotPassed);
  return config.TIME_SLOTS.filter((t) => !unavailable.has(t));
}

/**
 * Дата и время вместе: слот не должен быть занятым или прошедшим. Неподходящее поле сбрасывается.
 * kind: "time_busy" (занято другим заказом), "time_passed" (время уже прошло),
 * "date_full" (на эту дату свободного времени нет).
 */
export function checkSlot(draft) {
  const f = draft.fields;
  if (!f.date || !f.time) return [];
  const busy = db.busyTimes(f.date);
  const passed = slotPassed(f.date, f.time);
  if (!passed && !busy.has(f.time)) return [];

  const free = freeSlots(f.date);
  const time = f.time;
  const date = f.date;
  f.time = null;
  if (free.length === 0) {
    f.date = null;
    return [{
      field: "date", kind: "date_full", date, time, free,
      allPassed: config.TIME_SLOTS.every((t) => slotPassed(date, t)),
      message: `на ${fmtShort(date)} свободного времени нет. Выберите другую дату`,
    }];
  }
  const kind = passed ? "time_passed" : "time_busy";
  const message = passed
    ? `время ${time} уже прошло`
    : `время ${time} на ${fmtShort(date)} уже занято`;
  return [{ field: "time", kind, date, time, free, message }];
}

/**
 * Запасной разбор, если модель ничего не вернула, а бот ждёт ровно одно поле:
 * пробуем понять ответ клиента кодом (телефон, площадь, дата, время, имя, адрес).
 */
export function fallbackSingleField(field, text) {
  const t = text.trim();
  if (!t || t.includes("?")) return null;
  try {
    if (field === "phone") {
      const m = /\+?\d[\d\s\-()]{8,}\d/.exec(t);
      return m ? { phone: m[0] } : null;
    }
    if (field in PARSERS) return { [field]: PARSERS[field](t) && t };
  } catch {
    return null;
  }
  return null;
}
