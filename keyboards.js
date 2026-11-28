// Клавиатуры бота.
import { InlineKeyboard, Keyboard } from "grammy";
import * as config from "./config.js";
import { addDays, fmtShort, todayIso, weekdayIndex, WEEKDAYS } from "./dates.js";
import { money } from "./pricing.js";

export const BTN_ORDER = "🧹 Заказать уборку";
export const BTN_PRICES = "💰 Цены";
export const BTN_MY_ORDERS = "📋 Мои заказы";
export const BTN_ABOUT = "ℹ️ О компании";
export const BTN_CANCEL = "❌ Отмена";
export const BTN_SEND_PHONE = "📱 Отправить номер";

export const mainMenu = () =>
  new Keyboard()
    .text(BTN_ORDER).row()
    .text(BTN_PRICES).text(BTN_MY_ORDERS).row()
    .text(BTN_ABOUT)
    .resized();

export const phoneKeyboard = () =>
  new Keyboard().requestContact(BTN_SEND_PHONE).row().text(BTN_CANCEL).resized().oneTime();

const cancelRow = (kb) => kb.row().text("❌ Отменить заказ", "order:cancel");

export const cancelOnlyKb = () => cancelRow(new InlineKeyboard());

export function cleaningTypesKb() {
  const kb = new InlineKeyboard();
  for (const [key, c] of Object.entries(config.CLEANING_TYPES)) {
    kb.text(`${c.name} — ${money(c.rate)}/м²`, `type:${key}`).row();
  }
  return cancelRow(kb);
}

export function datesKb() {
  const kb = new InlineKeyboard();
  const today = todayIso();
  for (let i = 0; i < config.DATE_BUTTONS_DAYS; i++) {
    const iso = addDays(today, i);
    let label = `${fmtShort(iso)} (${WEEKDAYS[weekdayIndex(iso)]})`;
    if (i === 0) label = "Сегодня " + label;
    kb.text(label, `date:${iso}`);
    if (i % 2 === 1) kb.row();
  }
  return cancelRow(kb.row());
}

export function timesKb(unavailable) {
  const kb = new InlineKeyboard();
  config.TIME_SLOTS.forEach((t, i) => {
    if (unavailable.has(t)) kb.text(`⛔ ${t}`, "time:busy");
    else kb.text(t, `time:${t}`);
    if (i % 2 === 1) kb.row();
  });
  kb.row().text("⬅️ Другая дата", "time:back");
  return cancelRow(kb);
}

export function extrasKb(selected) {
  const kb = new InlineKeyboard();
  for (const [key, e] of Object.entries(config.EXTRAS)) {
    const mark = selected.includes(key) ? "✅" : "▫️";
    kb.text(`${mark} ${e.name} +${money(e.price)}`, `extra:${key}`).row();
  }
  kb.text("Готово ➡️", "extras_done");
  return cancelRow(kb);
}

export const confirmKb = () =>
  new InlineKeyboard().text("✅ Согласен, оформить", "confirm:yes").row().text("❌ Отмена", "confirm:no");

// --- Заявка, разобранная из свободного текста (JSON) ------------------------
export const draftCancelKb = () => new InlineKeyboard().text("❌ Отменить заявку", "draft:no");

export const draftConfirmKb = () =>
  new InlineKeyboard().text("✅ Подтвердить", "draft:yes").text("❌ Отмена", "draft:no");

// --- Мои заказы ---------------------------------------------------------------
export const cancelMyOrderKb = (id) => new InlineKeyboard().text("❌ Отменить заказ", `myorder:cancel:${id}`);

export const cancelMyOrderConfirmKb = (id) =>
  new InlineKeyboard().text("Да, отменить", `myorder:yes:${id}`).text("Нет, оставить", `myorder:no:${id}`);

/** Кнопки со свободным временем для заявки из свободного текста. */
export function draftTimesKb(slots) {
  const kb = new InlineKeyboard();
  for (const t of slots) kb.text(t, `draft:time:${t}`);
  return kb.row().text("❌ Отменить заявку", "draft:no");
}
