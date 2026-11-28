// Деньги и даты для консультанта считает код, а не модель.
//
// Из сообщения клиента код достаёт вид уборки, площадь, допуслуги и даты («завтра», «в субботу»),
// считает сумму по прайсу (pricing.js) и отдаёт модели готовый текст. Модель только объясняет его.
import * as config from "./config.js";
import { addDays, fmtDate, parseIso, todayIso, weekdayIndex } from "./dates.js";
import { calculatePrice, money } from "./pricing.js";

// --- Разбор сообщения ----------------------------------------------------------
const normalize = (text) => String(text ?? "").toLowerCase().replaceAll("ё", "е");

const PRICE_RE =
  /сколько|скольк|стои|цен[аыуе]|ценник|прайс|поч[её]м|посчита|рассчита|расчет|обойд|тенге|тг(?!\p{L})|₸|дорого|қанша|баға|how much|price|cost/u;
// «во сколько приезжаете», «сколько длится» — это про время, а не про деньги
const NOT_PRICE_RE =
  /во\s+сколько(?!\s+(мне\s+)?(это\s+)?(обойд|выйдет|встанет))|сколько\s+(по\s+)?(времени|час|длит|занима|клинер|человек)\p{L}*/gu;

export const isPriceQuestion = (text) => PRICE_RE.test(normalize(text).replace(NOT_PRICE_RE, " "));

const SERVICE_PATTERNS = {
  support: /поддержива|поддержк|регулярн|обычн(ая|ую|ой)|текущ(ая|ую|ей)|support|regular clean/u,
  general: /генерал|general/u,
  renovation: /после\s+(ремонт|стройк)|послеремонт|строительн\p{L}*\s+пыл|renovation/u,
};

export function findServices(text) {
  const t = normalize(text);
  return Object.keys(SERVICE_PATTERNS).filter((key) => SERVICE_PATTERNS[key].test(t));
}

const EXTRA_STEMS = {
  windows: "(?:окн|окон|окош|window)",
  fridge: "(?:холодильник|fridge)",
  oven: "(?:духов|oven)",
  balcony: "(?:балкон|лоджи|balcon)",
};

/** Какие допуслуги клиент просит добавить и от каких отказывается («без окон», «балкон не нужен»). */
export function findExtras(text) {
  const t = normalize(text);
  const wanted = [];
  const refused = [];
  for (const [key, stem] of Object.entries(EXTRA_STEMS)) {
    if (!new RegExp(stem, "u").test(t)) continue;
    const no = new RegExp(
      `(?:без|кроме)\\s+(?:(?:мытья|мойки|уборки)\\s+)?${stem}|` +
        `${stem}\\p{L}*(?:\\s+(?:мыть|убирать))?\\s+(?:не\\s+(?:нуж|надо|требу|мыть)|убрать из)`,
      "u",
    );
    (no.test(t) ? refused : wanted).push(key);
  }
  return { wanted, refused };
}

// «60 м²», «60 кв.м», «60 квадратов», «площадь 60». «кв 12» (номер квартиры) площадью не считается.
const AREA_RES = [
  /(?<![\d.,])(\d{1,4})(?:[.,]\d+)?\s*(?:м²|м2|m2|м\.?\s?кв|кв\.?\s?м(?!\p{L})|кв\.?\s?метр|квадрат|шаршы|метр|sq\.?\s?m|square|кв(?!\p{L})(?!\.?\s*\d))/gu,
  /площад\p{L}*\s*(?:[—:=-]\s*)?(?:около\s+|примерно\s+)?(\d{1,4})(?![\d:])/gu,
];

export function findAreas(text) {
  const t = normalize(text);
  const found = [];
  for (const re of AREA_RES) {
    for (const m of t.matchAll(re)) found.push(Number(m[1]));
  }
  return [...new Set(found)].slice(0, 3);
}

// --- Даты ----------------------------------------------------------------------
const WEEKDAY_PATTERNS = [
  "понедельник(?:а|у)?",
  "вторник(?:а|у)?",
  "сред[ауы]",
  "четверг(?:а|у)?",
  "пятниц[ауы]",
  "суббот[ауы]",
  "воскресень[еяю]",
];
const MONTH_STEMS = [
  "января", "февраля", "марта", "апреля", "мая", "июня",
  "июля", "августа", "сентября", "октября", "ноября", "декабря",
];
const NUMBER_WORDS = { один: 1, одну: 1, два: 2, две: 2, три: 3, четыре: 4, пять: 5 };
const WEEKDAY_NAMES = [
  "понедельник", "вторник", "среда", "четверг", "пятница", "суббота", "воскресенье",
];

/** Дата с числом и месяцем без года: ближайшая такая дата начиная с сегодняшней. */
function upcoming(day, month, year, today) {
  const make = (y) => `${y}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  if (year) return parseIso(make(year)) ? make(year) : null;
  const thisYear = Number(today.slice(0, 4));
  for (const y of [thisYear, thisYear + 1]) {
    if (parseIso(make(y)) && make(y) >= today) return make(y);
  }
  return null;
}

/**
 * Переводит даты из сообщения в «YYYY-MM-DD».
 * «в субботу» — ближайшая суббота после сегодняшнего дня (как в разборе заявки),
 * «в следующую субботу» — суббота следующей календарной недели.
 * @returns {{phrase: string, iso: string}[]}
 */
export function findDates(text, today = todayIso()) {
  const t = normalize(text);
  const found = [];
  const add = (match, iso) => {
    if (iso) found.push({ index: match.index, phrase: match[0].trim(), iso });
  };
  const each = (source, handler) => {
    for (const m of t.matchAll(new RegExp(`(?<![\\p{L}\\d])(?:${source})(?![\\p{L}\\d])`, "gu"))) handler(m);
  };

  each("сегодня|бүгін|today", (m) => add(m, today));
  each("послезавтра", (m) => add(m, addDays(today, 2)));
  each("завтра|ертең|tomorrow", (m) => add(m, addDays(today, 1)));

  each("через\\s+(?:(\\d{1,2}|один|одну|два|две|три|четыре|пять)\\s+)?(день|дня|дней|неделю|недели|недель)", (m) => {
    const count = m[1] ? NUMBER_WORDS[m[1]] ?? Number(m[1]) : 1;
    add(m, addDays(today, count * (m[2].startsWith("нед") ? 7 : 1)));
  });

  const todayWd = weekdayIndex(today);
  const nextMonday = addDays(today, 7 - todayWd);
  WEEKDAY_PATTERNS.forEach((pattern, target) => {
    each(`(?:(следующ\\p{L}+)\\s+)?(?:${pattern})`, (m) => {
      const nextWeek = m[1] || /на\s+следующей\s+неделе/u.test(t);
      add(m, nextWeek ? addDays(nextMonday, target) : addDays(today, (target - todayWd + 7) % 7 || 7));
    });
  });

  each("выходные|выходных", (m) => {
    // в воскресенье «выходные» — это уже следующие
    const saturday = addDays(today, (5 - todayWd + 7) % 7 || 7);
    const base = /следующ/u.test(t) ? addDays(nextMonday, 5) : saturday;
    add(m, base);
    add(m, addDays(base, 1));
  });

  each("(\\d{1,2})[./](\\d{2})(?:[./](\\d{4}))?(?!\\s*(?:м²|м2|кв|квадрат|метр))", (m) => {
    add(m, upcoming(Number(m[1]), Number(m[2]), m[3], today));
  });
  each(`(\\d{1,2})(?:-?го)?\\s+(${MONTH_STEMS.join("|")})(?:\\s+(\\d{4}))?`, (m) => {
    add(m, upcoming(Number(m[1]), MONTH_STEMS.indexOf(m[2]) + 1, m[3], today));
  });

  const seen = new Set();
  return found
    .sort((a, b) => a.index - b.index)
    .filter((d) => !seen.has(d.iso) && seen.add(d.iso))
    .map(({ phrase, iso }) => ({ phrase, iso }));
}

// --- Расчёт --------------------------------------------------------------------
/**
 * Собирает, что именно считать. Недостающее (вид уборки, площадь, допуслуги) берётся из прошлых
 * сообщений клиента: «сколько стоит генеральная?» → «у меня 60 квадратов».
 * Возвращает null, если это не разговор о цене.
 */
export function priceRequest(text, pastUserTexts = []) {
  const current = {
    services: findServices(text),
    areas: findAreas(text),
    extras: findExtras(text),
  };
  const askedBefore = pastUserTexts.some(isPriceQuestion);

  // ответ одним числом («60») на вопрос о площади
  const bare = /^\s*(\d{2,3})\s*[.!]?\s*$/.exec(text);
  if (bare && askedBefore) current.areas = [Number(bare[1])];

  const mentionsSomething =
    current.services.length || current.areas.length || current.extras.wanted.length || current.extras.refused.length;
  const relevant = isPriceQuestion(text) || current.areas.length || (askedBefore && mentionsSomething);
  if (!relevant) return null;

  let services = [];
  let areas = [];
  let extras = [];
  // вид уборки и площадь названы сразу — это новый вопрос, старое не подмешиваем
  const fresh = current.services.length && current.areas.length;
  if (!fresh) {
    for (const past of pastUserTexts) {
      const s = findServices(past);
      const a = findAreas(past);
      const e = findExtras(past);
      if (s.length) services = s;
      if (a.length) areas = a;
      extras = [...extras.filter((k) => !e.refused.includes(k)), ...e.wanted];
    }
  }
  if (current.services.length) services = current.services;
  if (current.areas.length) areas = current.areas;
  extras = [...new Set([...extras, ...current.extras.wanted])].filter((k) => !current.extras.refused.includes(k));

  return { services, areas, extras };
}

// того, чего нет в прайсе, код не считает
const UNKNOWN_RE = /ковер|ковр|диван|мебел|химчист|матрас|штор|офис|фасад/u;

const extraList = (keys) => keys.map((k) => `${config.EXTRAS[k].name} — ${money(config.EXTRAS[k].price)}`).join("; ");

function calculationText(key, area, extras) {
  const price = calculatePrice(key, area, extras);
  const cleaning = config.CLEANING_TYPES[key];
  const parts = [`${cleaning.name} уборка, ${area} м²: ${area} × ${money(cleaning.rate)} = ${money(price.lines[0].amount)}`];
  if (extras.length) parts.push(extraList(extras));
  if (price.minApplied) {
    parts.push(
      `по тарифам выходит ${money(price.subtotal)}, это меньше минимального заказа, ` +
        `поэтому ИТОГО: ${money(price.total)}`,
    );
  } else {
    parts.push(`ИТОГО: ${money(price.total)}`);
  }
  return "- " + parts.join("; ");
}

function priceLines(text, pastUserTexts) {
  const request = priceRequest(text, pastUserTexts);
  if (!request) return [];
  const { areas, extras } = request;
  let { services } = request;

  if (UNKNOWN_RE.test(normalize(text)) && !findServices(text).length) {
    return ["- Клиент спрашивает о том, чего нет в прайсе. Сумму для этого не называй."];
  }

  const lines = [];
  const inRange = areas.filter((a) => a >= config.AREA_MIN && a <= config.AREA_MAX);
  for (const area of areas.filter((a) => !inRange.includes(a))) {
    lines.push(
      `- Площадь ${area} м² не принимается (только от ${config.AREA_MIN} до ${config.AREA_MAX} м²). ` +
        `Сумму не считаем, телефон: ${config.COMPANY_PHONE}.`,
    );
  }

  if (inRange.length) {
    if (!services.length) {
      services = Object.keys(config.CLEANING_TYPES);
      lines.push("- Вид уборки клиент не назвал, посчитаны все варианты:");
    }
    for (const area of inRange) for (const key of services) lines.push(calculationText(key, area, extras));
  } else if (!areas.length) {
    for (const key of services) {
      const c = config.CLEANING_TYPES[key];
      lines.push(`- ${c.name} уборка: ${money(c.rate)} за 1 м².`);
    }
    if (extras.length) {
      const sum = extras.reduce((total, k) => total + config.EXTRAS[k].price, 0);
      lines.push(`- Допуслуги (добавляются к стоимости уборки): ${extraList(extras)}; вместе ${money(sum)}.`);
    }
    lines.push(
      `- Площадь неизвестна, поэтому итоговую сумму уборки не называй, а спроси площадь. ` +
        `Минимальный заказ — ${money(config.MIN_ORDER)}.`,
    );
  }
  return lines;
}

function dateLines(text) {
  const today = todayIso();
  const last = addDays(today, config.MAX_DAYS_AHEAD);
  return findDates(text, today).map(({ phrase, iso }) => {
    let note = "";
    if (iso < today) note = " (эта дата уже прошла)";
    else if (iso > last) note = ` (дальше ${config.MAX_DAYS_AHEAD} дней вперёд заказы не принимаются)`;
    return `- «${phrase}» — это ${fmtDate(iso)}, ${WEEKDAY_NAMES[weekdayIndex(iso)]}${note}`;
  });
}

/**
 * Блок с готовыми суммами и датами для системного сообщения. Пустая строка, если считать нечего.
 * @param {string} text текущее сообщение клиента
 * @param {string[]} pastUserTexts прошлые сообщения клиента (старые первыми)
 */
export function buildFacts(text, pastUserTexts = []) {
  const prices = priceLines(text, pastUserTexts);
  const dates = dateLines(text);
  if (!prices.length && !dates.length) return "";

  const blocks = [
    "# ДАННЫЕ ОТ СИСТЕМЫ (посчитано программой для последнего сообщения клиента)",
    "Суммы и даты уже посчитаны. Бери их отсюда без изменений, сам не пересчитывай и объясни клиенту простыми словами.",
  ];
  if (prices.length) blocks.push("Стоимость (предварительная):", ...prices);
  if (dates.length) {
    blocks.push("Даты:", ...dates, "Свободно ли время, неизвестно: для записи направляй к кнопке «🧹 Заказать уборку».");
  }
  return blocks.join("\n");
}
