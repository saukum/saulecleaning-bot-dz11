// Главное меню: /start, «Цены», «О компании», «Мои заказы» (с отменой).
import { Composer } from "grammy";
import * as db from "../db.js";
import { todayIso } from "../dates.js";
import {
  BTN_ABOUT, BTN_MY_ORDERS, BTN_PRICES, cancelMyOrderConfirmKb, cancelMyOrderKb, mainMenu,
} from "../keyboards.js";
import * as texts from "../texts.js";

export const menu = new Composer();

/** Сбрасывает всё, что бот помнит о незаконченном заказе. */
export function resetSession(ctx) {
  ctx.session.step = null;
  ctx.session.order = {};
  ctx.session.draft = null;
}

menu.command(["start", "help"], async (ctx) => {
  resetSession(ctx);
  await ctx.reply(texts.welcome(ctx.from?.first_name ?? "гость"), { reply_markup: mainMenu() });
});

menu.command("prices", (ctx) => ctx.reply(texts.prices()));
menu.hears(BTN_PRICES, (ctx) => ctx.reply(texts.prices()));
menu.hears(BTN_ABOUT, (ctx) => ctx.reply(texts.about()));

async function showMyOrders(ctx) {
  const orders = db.getActiveOrders(ctx.from.id, todayIso());
  if (!orders.length) {
    await ctx.reply("У Вас пока нет активных заказов. Нажмите «🧹 Заказать уборку», чтобы оформить новый.");
    return;
  }
  await ctx.reply(`Ваши активные заказы: ${orders.length}`);
  for (const order of orders) {
    await ctx.reply(texts.orderCard(order), { reply_markup: cancelMyOrderKb(order.id) });
  }
}
menu.command("orders", showMyOrders);
menu.hears(BTN_MY_ORDERS, showMyOrders);

menu.callbackQuery(/^myorder:(cancel|yes|no):(\d+)$/, async (ctx) => {
  const [, action, rawId] = ctx.match;
  const orderId = Number(rawId);
  const userId = ctx.from.id;

  const order = db.getOrder(orderId, userId);
  if (!order) {
    await ctx.answerCallbackQuery({ text: "Заказ не найден", show_alert: true });
    return;
  }
  if (order.status !== "active") {
    await ctx.editMessageText(`Заказ №${orderId} уже отменён.`);
    await ctx.answerCallbackQuery();
    return;
  }

  if (action === "cancel") {
    // спрашиваем подтверждение, чтобы не отменить заказ случайным нажатием
    await ctx.editMessageText(texts.orderCard(order) + "\n\n<b>Отменить этот заказ?</b>", {
      reply_markup: cancelMyOrderConfirmKb(orderId),
    });
  } else if (action === "yes") {
    const done = db.cancelOrder(orderId, userId);
    await ctx.editMessageText(
      done ? `❌ Заказ №${orderId} отменён. Дата и время освобождены.` : `Заказ №${orderId} уже был отменён.`,
    );
  } else {
    await ctx.editMessageText(texts.orderCard(order), { reply_markup: cancelMyOrderKb(orderId) });
  }
  await ctx.answerCallbackQuery();
});
