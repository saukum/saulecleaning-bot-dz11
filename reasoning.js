// Включать ли рассуждение (reasoning) для сообщения клиента.
// Простое правило по ключевым словам, без отдельного запроса к модели.
// Правила проверяются сверху вниз, срабатывает первое подходящее.
import { findDates, isPriceQuestion } from "./facts.js";

const normalize = (text) => String(text ?? "").toLowerCase().replaceAll("ё", "е");

// перенос, отмена, опоздание
const CHANGE_RE = /перенос|перенес|переназнач|перезапис|отмен(?!н)|опазд|опозд|задержива|reschedul|cancel/u;

// расчёт цены: «сколько стоит», «цена» и т.п. (isPriceQuestion), а также площадь и скидки
const AREA_RE = /м²|м2(?!\d)|кв\.?\s?м(?!\p{L})|квадрат|скидк/u;
// в этих фразах «скольк» и «стои» не про деньги: «до скольки работаете», «из чего состоит уборка»
const NOT_MONEY_RE = /(?<!\p{L})(?:во|до|со|с|к|от)\s+скольк(?:и|их)(?!\p{L})|состо(?:ит|ят)/gu;

// бронь / заказ
const ORDER_RE =
  /запиш|записат|записыв|запись|закаж|заказ|оформ|брон|(?:хочу|нужн\p{L}*|надо)\s+(?:\p{L}+\s+)?(?:уборк|убрат)|(?<!\p{L})book/u;

// простой вопрос: приветствие, часы работы, адрес, услуги, контакты, оплата
const SIMPLE_RE =
  /привет|здравствуй|добр(?:ый|ое|ого)|салем|сәлем|(?<!\p{L})(?:hello|hi)(?!\p{L})|спасибо|часы работы|график|режим работы|работаете|открыты|адрес|где вы|где находи|какие\s+(?:у вас\s+)?(?:есть\s+)?услуги|что вы (?:делаете|предлагаете|умеете)|телефон|контакт|оплат/u;

// время словами и цифрами («15:00», «утром»); даты («завтра», «в субботу») ищет findDates
const TIME_RE = /\d{1,2}[:.]\d{2}|утром|вечером|(?<!\p{L})(?:в|к)\s+(?:обед|полдень)|\p{L}+\s+часов\s+(?:утра|вечера|дня)/u;

const on = (type) => ({ type, reasoning: true });
const off = (type) => ({ type, reasoning: false });

/**
 * Определяет тип сообщения и нужно ли рассуждение.
 * @param {string} text сообщение клиента
 * @param {{inDraft?: boolean, isOrder?: boolean}} context
 *   inDraft — клиент сейчас дописывает заявку; isOrder — бот разбирает сообщение как заявку
 * @returns {{type: string, reasoning: boolean}}
 */
export function classifyMessage(text, { inDraft = false, isOrder = false } = {}) {
  const t = normalize(text);
  const hasDigits = /\d/.test(t);

  if (CHANGE_RE.test(t)) return on("перенос / отмена");
  if (AREA_RE.test(t) || isPriceQuestion(t.replace(NOT_MONEY_RE, " "))) return on("расчёт цены");
  if (isOrder || ORDER_RE.test(t)) return on("бронь / заказ");
  // «вы работаете в субботу?» — вопрос про часы работы, а не запись
  if (!hasDigits && SIMPLE_RE.test(t)) return off("простой вопрос");
  if (hasDigits || TIME_RE.test(t) || findDates(t).length) return on("бронь / заказ");
  if (inDraft) return on("бронь / заказ"); // имя, адрес и другие ответы по заявке
  return off("простой вопрос");
}

/** Строка для консоли: тип сообщения, reasoning on/off, время ответа. */
export function formatLog({ type, reasoning }, milliseconds) {
  return `Тип: ${type} | reasoning: ${reasoning ? "on" : "off"} | время ответа: ${(milliseconds / 1000).toFixed(1)} с`;
}
