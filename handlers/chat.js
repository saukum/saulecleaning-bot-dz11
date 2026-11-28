// Свободный текст: приём заявки через JSON или ИИ-консультант.
//
// 1) Если у клиента уже есть черновик заявки — сообщение уточняет его.
// 2) Если сообщение похоже на заказ — отдельный запрос к модели возвращает JSON,
//    код проверяет поля и переспрашивает недостающие или неверные.
// 3) Иначе — вопрос уходит консультанту (системный промпт с примерами).
import { Composer } from "grammy";
import * as config from "../config.js";
import * as db from "../db.js";
import { askAi, extractOrder, ORDER_FIELDS } from "../ai.js";
import { fmtDate, fmtShort, fmtShortWd } from "../dates.js";
import {
  ACCEPTED_LABELS, applyExtraction, checkSlot, FIELD_LABELS, fallbackSingleField, freeSlots, hasValue,
  isExpired, missingFields, newDraft,
} from "../draft.js";
import { draftCancelKb, draftConfirmKb, draftTimesKb, mainMenu } from "../keyboards.js";
import { parseTime } from "../validators.js";
import { calculatePrice } from "../pricing.js";
import { classifyMessage, formatLog } from "../reasoning.js";
import * as texts from "../texts.js";
import { escape } from "../texts.js";
import { resetSession } from "./menu.js";

export const chat = new Composer();

// --- Похоже ли сообщение на заказ ---------------------------------------------
const QUESTION_START = /^\s*(сколько|почем|какая|какой|какие|какую|что|чем|как|есть ли|можно ли|а |вы |у вас)/i;
const STRONG_VERB = /(запиш|записать|закаж|заказать|оформи|оформить)/i;
const CLEAN_WORD = /(уборк|убрат|клининг)/i;
const WANT_VERB = /(хочу|хотел|нужн|надо|требуется|вызвать|вызов)/i;

function hasOrderDetails(t) {
  return /\d{2,3}\s*(м2|м²|кв)/i.test(t) || /\d{10,11}/.test(t.replace(/\D+/g, "")) || /\b\d{1,2}[:.]\d{2}\b/.test(t);
}

export function looksLikeOrder(text) {
  if (QUESTION_START.test(text)) return false;
  if (text.includes("?") && !STRONG_VERB.test(text)) return false;
  return STRONG_VERB.test(text) || (CLEAN_WORD.test(text) && (WANT_VERB.test(text) || hasOrderDetails(text)));
}

// --- Тексты --------------------------------------------------------------------
function describe(draft, field) {
  const v = draft.fields[field];
  switch (field) {
    case "service": return config.CLEANING_TYPES[v].name;
    case "date": return fmtShortWd(v);
    case "area": return `${v} м²`;
    case "extras": return v.map((k) => config.EXTRAS[k].name).join(", ");
    default: return escape(v);
  }
}

function summaryText(draft) {
  const f = draft.fields;
  const price = calculatePrice(f.service, f.area, f.extras);
  return (
    "🧾 <b>Ваша заявка</b>\n\n" +
    `Вид уборки: ${config.CLEANING_TYPES[f.service].name}\n` +
    `Дата и время: ${fmtDate(f.date)}, ${f.time}\n` +
    `Площадь: ${f.area} м²\n` +
    `Имя: ${escape(f.name)}\n` +
    `Адрес: ${escape(f.address)}\n` +
    `Телефон: ${escape(f.phone)}\n\n` +
    `${texts.priceBreakdown(price)}\n\n` +
    "Всё верно? Нажмите «Подтвердить» или напишите, что поправить (например, «время 15:00»)."
  );
}

const joinRu = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} и ${items.at(-1)}` : items.join(""));
const needText = (draft) => joinRu(missingFields(draft).map((f) => FIELD_LABELS[f]));
const capitalize = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const sentence = (t) => (/[.!?:]$/.test(t) ? t : t + ".");

/** Текст одной ошибки: причина названа настоящая (занято / прошло / нет мест / неверный формат). */
function errorText(e) {
  switch (e.kind) {
    case "time_busy":
      return `К сожалению, ${e.time} на ${fmtShort(e.date)} уже занято. Выберите другое время:`;
    case "time_passed":
      return `К сожалению, ${e.time} сегодня уже прошло. Выберите другое время:`;
    case "date_full":
      if (e.allPassed) {
        return `К сожалению, ${e.time} уже прошло, а позже сегодня свободного времени нет. Напишите другую дату.`;
      }
      return `К сожалению, на ${fmtShort(e.date)} свободного времени нет. Напишите другую дату.`;
    default:
      return sentence(capitalize(escape(e.message)));
  }
}

/**
 * Собирает ответ на заявку: что записали, что не прошло проверку (с настоящей причиной)
 * и что ещё нужно. Поле с ошибкой упоминается только в ошибке. Пустые значения не выводятся.
 */
export function buildReply(draft, accepted, errors) {
  const parts = [];
  const shown = accepted.filter((f) => hasValue(draft, f));
  if (shown.length === 1) {
    parts.push(`Записала ${FIELD_LABELS[shown[0]]}: ${describe(draft, shown[0])} ✅`);
  } else if (shown.length > 1) {
    parts.push("Записала: " + shown.map((f) => `${ACCEPTED_LABELS[f]} — ${describe(draft, f)}`).join(", ") + " ✅");
  }
  for (const e of errors) parts.push(errorText(e));

  const errored = new Set(errors.map((e) => e.field));
  const ask = missingFields(draft).filter((f) => !errored.has(f)).map((f) => FIELD_LABELS[f]);
  const timeError = errors.find((e) => e.field === "time");

  if (missingFields(draft).length === 0) {
    return { text: [parts.join("\n"), summaryText(draft)].filter(Boolean).join("\n\n"), kb: draftConfirmKb() };
  }
  if (ask.length) parts.push(`${parts.length ? "Ещё подскажите" : "Подскажите, пожалуйста"}: ${joinRu(ask)}.`);
  const kb = timeError ? draftTimesKb(timeError.free ?? freeSlots(draft.fields.date)) : draftCancelKb();
  return { text: parts.join("\n"), kb };
}

// --- Заявка через JSON ----------------------------------------------------------
async function handleOrderText(ctx, text, fresh, { reasoning }) {
  await ctx.replyWithChatAction("typing");
  const draft = ctx.session.draft ?? newDraft();
  const waiting = fresh ? [] : missingFields(draft).map((f) => FIELD_LABELS[f]);
  const res = await extractOrder(text, waiting, { reasoning });

  let data = res.ok ? res.data : null;
  let found = data && ORDER_FIELDS.some((f) => data[f] != null);

  // модель ничего не дала, а ждём ровно одно поле: пробуем понять ответ кодом
  const missing = missingFields(draft);
  if (!found && !fresh && missing.length === 1) {
    const fb = fallbackSingleField(missing[0], text);
    if (fb) {
      data = Object.fromEntries(ORDER_FIELDS.map((f) => [f, fb[f] ?? null]));
      found = true;
    }
  }

  if (!found) {
    if (res.ok) {
      // это не заявка: отвечает консультант (если черновик есть — напоминаем, что заявка ждёт)
      const reply = await askAi(ctx.from.id, text, { reasoning });
      const tail = fresh ? "" : `\n\nПродолжим заявку? Мне ещё нужно: ${needText(draft)}.`;
      await ctx.reply(escape(reply + tail), fresh || !missing.length ? {} : { reply_markup: draftCancelKb() });
    } else if (res.reason === "not_json") {
      // модель ответила не JSON даже после повтора: честно переспрашиваем
      await ctx.reply(
        "Не получилось разобрать сообщение. Напишите, пожалуйста, ещё раз — например: " +
          "«генеральная уборка 70 м² в субботу в 12, Анна, ул. Абая 100 кв. 5, 87001234567». " +
          "Или нажмите «🧹 Заказать уборку» — оформим по шагам.",
        fresh ? {} : { reply_markup: draftCancelKb() },
      );
    } else {
      await ctx.reply(
        "Сейчас не получается разобрать заявку: ИИ временно недоступен. " +
          `Нажмите «🧹 Заказать уборку» — оформим по шагам, или позвоните: ${config.COMPANY_PHONE}.`,
        { reply_markup: mainMenu() },
      );
    }
    return;
  }

  const { accepted, errors } = applyExtraction(draft, data);
  if (accepted.length || errors.length) ctx.session.draft = draft;

  const reply = buildReply(draft, accepted, errors);
  await ctx.reply(reply.text, { reply_markup: reply.kb });
}

// --- Кнопки «Подтвердить / Отмена» ---------------------------------------------
chat.callbackQuery("draft:no", async (ctx) => {
  resetSession(ctx);
  await ctx.editMessageReplyMarkup().catch(() => {});
  await ctx.reply("Заявка отменена. Если захотите вернуться — напишите заказ или нажмите «🧹 Заказать уборку».", {
    reply_markup: mainMenu(),
  });
  await ctx.answerCallbackQuery();
});

chat.callbackQuery(/^draft:time:(\d{2}:\d{2})$/, async (ctx) => {
  const draft = ctx.session.draft;
  if (!draft) {
    await ctx.answerCallbackQuery({ text: "Заявка устарела. Напишите заказ заново.", show_alert: true });
    return;
  }
  draft.fields.time = parseTime(ctx.match[1]);
  const errors = checkSlot(draft); // время могли занять, пока клиент думал
  draft.updatedAt = Date.now();
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => {});
  const reply = buildReply(draft, errors.length ? [] : ["time"], errors);
  await ctx.reply(reply.text, { reply_markup: reply.kb });
});

chat.callbackQuery("draft:yes", async (ctx) => {
  const draft = ctx.session.draft;
  if (!draft || missingFields(draft).length) {
    await ctx.answerCallbackQuery({ text: "Заявка устарела. Напишите заказ заново.", show_alert: true });
    return;
  }
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup().catch(() => {});

  // слот могли занять, пока клиент думал
  const slotErrors = checkSlot(draft);
  if (slotErrors.length) {
    const reply = buildReply(draft, [], slotErrors);
    await ctx.reply(reply.text, { reply_markup: reply.kb });
    return;
  }

  const f = draft.fields;
  const price = calculatePrice(f.service, f.area, f.extras).total;
  const cleaning = config.CLEANING_TYPES[f.service];
  const extras = f.extras.map((k) => config.EXTRAS[k].name);
  let id;
  try {
    id = db.createOrder({
      userId: ctx.from.id, cleaningKey: f.service, cleaningName: cleaning.name, date: f.date, time: f.time,
      area: f.area, extras, price, name: f.name, address: f.address, phone: f.phone,
    });
  } catch (err) {
    if (!(err instanceof db.SlotTakenError)) throw err;
    const taken = { field: "time", kind: "time_busy", date: f.date, time: f.time };
    f.time = null;
    const reply = buildReply(draft, [], [{ ...taken, free: freeSlots(f.date) }]);
    await ctx.reply(reply.text, { reply_markup: reply.kb });
    return;
  }
  const card = texts.orderCard({
    id, cleaning_name: cleaning.name, area: f.area, date: f.date, time: f.time, extras,
    address: f.address, name: f.name, phone: f.phone, price,
  });
  resetSession(ctx);
  await ctx.reply(
    `✅ <b>Заказ №${id} оформлен!</b>\n\n${card}\n\n` +
      `Менеджер свяжется с Вами для подтверждения. Вопросы по заказу: ${config.COMPANY_PHONE}.\n` +
      "Посмотреть или отменить заказ можно в разделе «📋 Мои заказы».",
    { reply_markup: mainMenu() },
  );
});

// --- Весь остальной текст ---------------------------------------------------------
chat.on("message:text", async (ctx) => {
  const text = ctx.message.text;
  if (ctx.session.draft && isExpired(ctx.session.draft)) ctx.session.draft = null;

  const inDraft = Boolean(ctx.session.draft);
  const isOrder = !inDraft && looksLikeOrder(text);
  // тип сообщения определяет код: от него зависит, включать ли рассуждение
  const mode = classifyMessage(text, { inDraft, isOrder });
  const started = performance.now();
  try {
    if (inDraft || isOrder) {
      await handleOrderText(ctx, text, isOrder, mode);
    } else {
      await ctx.replyWithChatAction("typing");
      const reply = await askAi(ctx.from.id, text, { reasoning: mode.reasoning });
      // ответ ИИ — обычный текст, поэтому экранируем HTML
      await ctx.reply(escape(reply.slice(0, 4000)));
    }
  } finally {
    console.log(formatLog(mode, performance.now() - started));
  }
});

chat.on("message", (ctx) =>
  ctx.reply("Я понимаю только текстовые сообщения. Напишите вопрос или выберите действие в меню.", {
    reply_markup: mainMenu(),
  }),
);

// Кнопки заявки от старых сообщений
chat.callbackQuery(/^draft:/, (ctx) =>
  ctx.answerCallbackQuery({ text: "Эта кнопка устарела.", show_alert: true }),
);
