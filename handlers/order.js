// Сценарий заказа уборки кнопками: пошаговый диалог с проверкой ввода.
//
// Шаги: вид уборки → дата → время → площадь → допуслуги → расчёт → согласие
// → имя → адрес → телефон → запись в SQLite.
// Состояние хранится в ctx.session: step (текущий шаг) и order (собранные данные).
import { Composer } from "grammy";
import * as config from "../config.js";
import * as db from "../db.js";
import { fmtDate, slotPassed } from "../dates.js";
import {
  BTN_CANCEL, BTN_ORDER, cancelOnlyKb, cleaningTypesKb, confirmKb, datesKb, extrasKb,
  mainMenu, phoneKeyboard, timesKb,
} from "../keyboards.js";
import { calculatePrice } from "../pricing.js";
import * as texts from "../texts.js";
import {
  InputError, normalizePhone, parseAddress, parseArea, parseDate, parseName, unavailableTimes,
} from "../validators.js";
import { resetSession } from "./menu.js";

export const order = new Composer();

const CANCELLED_TEXT = "Оформление заказа отменено. Если захотите вернуться — нажмите «🧹 Заказать уборку».";

/** Для нажатия кнопки правим сообщение с кнопками, для текста — отправляем новое. */
async function show(ctx, text, kb) {
  const extra = kb ? { reply_markup: kb } : {};
  if (ctx.callbackQuery) {
    try {
      await ctx.editMessageText(text, extra);
      return;
    } catch {
      /* сообщение нельзя изменить — отправим новое */
    }
  }
  await ctx.reply(text, extra);
}

// ----------------------------------------------------------------------------
// Вспомогательные шаги
// ----------------------------------------------------------------------------
async function showTimeStep(ctx, dateIso, note = "") {
  const unavailable = unavailableTimes(dateIso, db.busyTimes(dateIso), slotPassed);
  if (config.TIME_SLOTS.every((t) => unavailable.has(t))) {
    ctx.session.step = "date";
    await show(ctx, `${note}На ${fmtDate(dateIso)} свободного времени нет. Выберите другую дату:`, datesKb());
    return;
  }
  ctx.session.order.date = dateIso;
  ctx.session.step = "time";
  await show(
    ctx,
    `${note}Дата: <b>${fmtDate(dateIso)}</b>\n\nШаг 3 из 5. Выберите время начала уборки (⛔ — занято):`,
    timesKb(unavailable),
  );
}

/** Считает цену в коде и показывает клиенту подробный расчёт. */
async function showSummary(ctx) {
  const o = ctx.session.order;
  const price = calculatePrice(o.cleaning, o.area, o.extras);
  o.price = price.total;
  ctx.session.step = "confirm";
  const text =
    "🧾 <b>Ваш заказ</b>\n\n" +
    `Вид уборки: ${config.CLEANING_TYPES[o.cleaning].name}\n` +
    `Дата и время: ${fmtDate(o.date)}, ${o.time}\n` +
    `Площадь: ${o.area} м²\n\n` +
    `${texts.priceBreakdown(price)}\n\nОформляем заказ?`;
  await show(ctx, text, confirmKb());
}

/** Записывает заказ в базу. Если слот только что заняли — предлагаем другое время. */
async function finalizeOrder(ctx) {
  const o = ctx.session.order;
  const extrasNames = o.extras.map((k) => config.EXTRAS[k].name);
  const cleaning = config.CLEANING_TYPES[o.cleaning];
  let id;
  try {
    id = db.createOrder({
      userId: ctx.from.id, cleaningKey: o.cleaning, cleaningName: cleaning.name, date: o.date,
      time: o.time, area: o.area, extras: extrasNames, price: o.price, name: o.name,
      address: o.address, phone: o.phone,
    });
  } catch (err) {
    if (!(err instanceof db.SlotTakenError)) throw err;
    o.retime = true;
    await ctx.reply(
      "⚠️ К сожалению, это время только что заняли. Выберите другое время — остальные данные заказа я сохранил.",
      { reply_markup: mainMenu() },
    );
    await showTimeStep(ctx, o.date);
    return;
  }
  const card = texts.orderCard({
    id, cleaning_name: cleaning.name, area: o.area, date: o.date, time: o.time,
    extras: extrasNames, address: o.address, name: o.name, phone: o.phone, price: o.price,
  });
  resetSession(ctx);
  await ctx.reply(
    `✅ <b>Заказ №${id} оформлен!</b>\n\n${card}\n\n` +
      `Менеджер свяжется с Вами для подтверждения. Вопросы по заказу: ${config.COMPANY_PHONE}.\n` +
      "Посмотреть или отменить заказ можно в разделе «📋 Мои заказы».",
    { reply_markup: mainMenu() },
  );
}

// ----------------------------------------------------------------------------
// Отмена (работает на любом шаге; сбрасывает и заявку из свободного текста)
// ----------------------------------------------------------------------------
async function cancelByText(ctx) {
  if (!ctx.session.step && !ctx.session.draft) {
    await ctx.reply("Сейчас нечего отменять.", { reply_markup: mainMenu() });
    return;
  }
  resetSession(ctx);
  await ctx.reply(CANCELLED_TEXT, { reply_markup: mainMenu() });
}
order.command("cancel", cancelByText);
order.hears(BTN_CANCEL, cancelByText);

order.callbackQuery("order:cancel", async (ctx) => {
  resetSession(ctx);
  await show(ctx, CANCELLED_TEXT);
  await ctx.answerCallbackQuery();
});

// ----------------------------------------------------------------------------
// Шаг 1. Вид уборки
// ----------------------------------------------------------------------------
async function startOrder(ctx) {
  resetSession(ctx);
  ctx.session.step = "type";
  await ctx.reply("🧹 <b>Оформим заказ уборки</b>\n\nШаг 1 из 5. Выберите вид уборки:", {
    reply_markup: cleaningTypesKb(),
  });
}
order.command("order", startOrder);
order.hears(BTN_ORDER, startOrder);

order.callbackQuery(/^type:(\w+)$/, async (ctx, next) => {
  if (ctx.session.step !== "type") return next();
  const key = ctx.match[1];
  if (!(key in config.CLEANING_TYPES)) {
    await ctx.answerCallbackQuery({ text: "Неизвестный вид уборки", show_alert: true });
    return;
  }
  Object.assign(ctx.session.order, { cleaning: key, extras: [], retime: false });
  ctx.session.step = "date";
  await show(
    ctx,
    `Вид уборки: <b>${config.CLEANING_TYPES[key].name}</b>\n\n` +
      "Шаг 2 из 5. Выберите дату кнопкой или введите свою в формате ДД.ММ (например, 25.11):",
    datesKb(),
  );
  await ctx.answerCallbackQuery();
});

// ----------------------------------------------------------------------------
// Шаг 2. Дата
// ----------------------------------------------------------------------------
order.callbackQuery(/^date:([\d-]+)$/, async (ctx, next) => {
  if (ctx.session.step !== "date") return next();
  let iso;
  try {
    iso = parseDate(ctx.match[1]);
  } catch (err) {
    if (!(err instanceof InputError)) throw err;
    await ctx.answerCallbackQuery({ text: err.message, show_alert: true });
    return;
  }
  await showTimeStep(ctx, iso);
  await ctx.answerCallbackQuery();
});

// ----------------------------------------------------------------------------
// Шаг 3. Время
// ----------------------------------------------------------------------------
order.callbackQuery(/^time:(.+)$/, async (ctx, next) => {
  if (ctx.session.step !== "time") return next();
  const value = ctx.match[1];
  const o = ctx.session.order;

  if (value === "back") {
    ctx.session.step = "date";
    await show(ctx, "Выберите другую дату кнопкой или введите её в формате ДД.ММ:", datesKb());
  } else if (value === "busy") {
    await ctx.answerCallbackQuery({ text: "Это время занято или уже прошло. Выберите другое.", show_alert: true });
    return;
  } else if (!config.TIME_SLOTS.includes(value)) {
    await ctx.answerCallbackQuery({ text: "Неизвестное время", show_alert: true });
    return;
  } else if (unavailableTimes(o.date, db.busyTimes(o.date), slotPassed).has(value)) {
    // повторная проверка: слот могли занять, пока клиент думал
    await showTimeStep(ctx, o.date, "⚠️ Это время уже занято, выберите другое.\n\n");
  } else {
    o.time = value;
    if (o.retime) {
      await showSummary(ctx);
    } else {
      ctx.session.step = "area";
      await show(
        ctx,
        `Дата и время: <b>${fmtDate(o.date)}, ${value}</b>\n\n` +
          `Шаг 4 из 5. Введите площадь квартиры в м² (от ${config.AREA_MIN} до ${config.AREA_MAX}):`,
        cancelOnlyKb(),
      );
    }
  }
  await ctx.answerCallbackQuery();
});

// ----------------------------------------------------------------------------
// Шаг 5. Дополнительные услуги
// ----------------------------------------------------------------------------
order.callbackQuery(/^extra:(\w+)$/, async (ctx, next) => {
  if (ctx.session.step !== "extras") return next();
  const key = ctx.match[1];
  if (!(key in config.EXTRAS)) {
    await ctx.answerCallbackQuery({ text: "Неизвестная услуга", show_alert: true });
    return;
  }
  const o = ctx.session.order;
  o.extras = o.extras.includes(key) ? o.extras.filter((k) => k !== key) : [...o.extras, key];
  await ctx.editMessageReplyMarkup({ reply_markup: extrasKb(o.extras) });
  await ctx.answerCallbackQuery();
});

order.callbackQuery("extras_done", async (ctx, next) => {
  if (ctx.session.step !== "extras") return next();
  await showSummary(ctx);
  await ctx.answerCallbackQuery();
});

// ----------------------------------------------------------------------------
// Расчёт → согласие
// ----------------------------------------------------------------------------
order.callbackQuery("confirm:no", async (ctx, next) => {
  if (ctx.session.step !== "confirm") return next();
  resetSession(ctx);
  await show(ctx, "Заказ отменён. Если захотите вернуться — нажмите «🧹 Заказать уборку».");
  await ctx.answerCallbackQuery();
});

order.callbackQuery("confirm:yes", async (ctx, next) => {
  if (ctx.session.step !== "confirm") return next();
  await ctx.answerCallbackQuery();
  await ctx.editMessageReplyMarkup();
  if (ctx.session.order.phone) {
    // контакты уже собраны (клиент выбирал новое время после занятого слота)
    await finalizeOrder(ctx);
    return;
  }
  ctx.session.step = "name";
  await ctx.reply("Отлично! Как Вас зовут?");
});

// ----------------------------------------------------------------------------
// Текстовые шаги: дата, площадь, имя, адрес, телефон
// ----------------------------------------------------------------------------
const TEXT_STEPS = {
  async date(ctx) {
    let iso;
    try {
      iso = parseDate(ctx.message.text);
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      await ctx.reply(`⚠️ ${err.message}`, { reply_markup: datesKb() });
      return;
    }
    await showTimeStep(ctx, iso);
  },
  async area(ctx) {
    let area;
    try {
      area = parseArea(ctx.message.text);
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      await ctx.reply(`⚠️ ${err.message}`, { reply_markup: cancelOnlyKb() });
      return;
    }
    ctx.session.order.area = area;
    ctx.session.step = "extras";
    await ctx.reply(
      `Площадь: <b>${area} м²</b>\n\nШаг 5 из 5. Выберите дополнительные услуги (можно несколько) и нажмите «Готово»:`,
      { reply_markup: extrasKb([]) },
    );
  },
  async name(ctx) {
    let name;
    try {
      name = parseName(ctx.message.text);
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      await ctx.reply(`⚠️ ${err.message}`);
      return;
    }
    ctx.session.order.name = name;
    ctx.session.step = "address";
    await ctx.reply(`Приятно познакомиться, ${texts.escape(name)}! Укажите адрес уборки: улица, дом, квартира.`);
  },
  async address(ctx) {
    let address;
    try {
      address = parseAddress(ctx.message.text);
    } catch (err) {
      if (!(err instanceof InputError)) throw err;
      await ctx.reply(`⚠️ ${err.message}`);
      return;
    }
    ctx.session.order.address = address;
    ctx.session.step = "phone";
    await ctx.reply(
      "Последний шаг: номер телефона для связи. Нажмите «📱 Отправить номер» " +
        "или введите его вручную, например +7 701 123 45 67.",
      { reply_markup: phoneKeyboard() },
    );
  },
  async phone(ctx) {
    let phone;
    if (ctx.message.contact) {
      const raw = ctx.message.contact.phone_number;
      try {
        phone = normalizePhone(raw);
      } catch {
        phone = "+" + raw.replace(/\D/g, ""); // контакт из Telegram считаем достоверным
      }
    } else {
      try {
        phone = normalizePhone(ctx.message.text);
      } catch (err) {
        if (!(err instanceof InputError)) throw err;
        await ctx.reply(`⚠️ ${err.message}`, { reply_markup: phoneKeyboard() });
        return;
      }
    }
    ctx.session.order.phone = phone;
    await finalizeOrder(ctx);
  },
};

// Всё остальное внутри сценария (чтобы ИИ не отвечал посреди заказа)
order.on("message", async (ctx, next) => {
  const step = ctx.session.step;
  if (!step) return next();
  const handler = TEXT_STEPS[step];
  if (handler && (ctx.message.text || (step === "phone" && ctx.message.contact))) {
    await handler(ctx);
  } else if (handler) {
    await ctx.reply("Пожалуйста, ответьте текстом на вопрос выше или отмените заказ командой /cancel.");
  } else {
    await ctx.reply("Пожалуйста, выберите вариант кнопками выше или отмените заказ командой /cancel.");
  }
});

// Кнопки от старых сообщений (сценарий уже закончен или начат заново)
order.callbackQuery(/^(type:|date:|time:|extra:|extras_done|confirm:)/, (ctx) =>
  ctx.answerCallbackQuery({
    text: "Эта кнопка устарела. Нажмите «🧹 Заказать уборку», чтобы начать заново.",
    show_alert: true,
  }),
);

