// Тексты сообщений бота (HTML-разметка Telegram).
import * as config from "./config.js";
import { fmtDate } from "./dates.js";
import { money } from "./pricing.js";

export const escape = (s) =>
  String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function welcome(firstName) {
  return (
    `Здравствуйте, ${escape(firstName)}! 👋\n` +
    `Меня зовут ${config.ASSISTANT_NAME}, я виртуальный менеджер клининговой компании ` +
    `«${config.COMPANY_NAME}» (${config.COMPANY_CITY}).\n\n` +
    "Помогу заказать уборку, расскажу о ценах и отвечу на вопросы. " +
    "Выберите действие в меню или просто напишите свой вопрос.\n\n" +
    "Заказать можно и одним сообщением, например: <i>«Хочу генеральную уборку 70 м² в субботу в 12, " +
    "Анна, ул. Абая 100 кв. 5, 87001234567»</i>. Я разберу заявку и переспрошу то, чего не хватает."
  );
}

export function prices() {
  const lines = ["💰 <b>Наши цены</b>\n"];
  for (const c of Object.values(config.CLEANING_TYPES)) {
    lines.push(`🧹 <b>${c.name}</b> — ${money(c.rate)}/м²\n<i>${c.includes}</i>\n`);
  }
  lines.push("<b>Дополнительные услуги:</b>");
  for (const e of Object.values(config.EXTRAS)) lines.push(`• ${e.name}: +${money(e.price)}`);
  lines.push(
    `\nСтоимость = площадь × тариф + допуслуги. Минимальный заказ — ${money(config.MIN_ORDER)}.\n` +
      `Площадь квартиры: от ${config.AREA_MIN} до ${config.AREA_MAX} м².`,
  );
  return lines.join("\n");
}

export function about() {
  return (
    `ℹ️ <b>О компании «${config.COMPANY_NAME}»</b>\n\n` +
    `Уборка квартир и домов в г. ${config.COMPANY_CITY}. Клинеры проходят обучение и проверку, ` +
    "приезжают со своим инвентарём и профессиональной гипоаллергенной химией.\n\n" +
    `📍 Адрес: г. ${config.COMPANY_CITY}, ${config.COMPANY_ADDRESS}\n` +
    `📞 Телефон: ${config.COMPANY_PHONE}\n` +
    `🕗 Работаем: ${config.COMPANY_HOURS}\n` +
    `⏰ Начало уборки: ${config.TIME_SLOTS.join(", ")}\n` +
    `💳 Оплата ${config.COMPANY_PAYMENT}\n\n` +
    "✅ Гарантия: если что-то не понравилось, бесплатно переделаем в течение 24 часов " +
    `после уборки. По вопросам качества: ${config.QUALITY_PHONE}.`
  );
}

export function priceBreakdown(price) {
  const lines = ["<b>Расчёт стоимости:</b>"];
  for (const line of price.lines) lines.push(`• ${line.title}: ${money(line.amount)}`);
  if (price.minApplied) {
    lines.push(
      `\nСумма по тарифам ${money(price.subtotal)} меньше минимального заказа ` +
        `(${money(config.MIN_ORDER)}), поэтому применяется минимальная стоимость.`,
    );
  }
  lines.push(`\n<b>Итого: ${money(price.total)}</b>`);
  return lines.join("\n");
}

/** Карточка заказа для «Мои заказы» и подтверждения. */
export function orderCard(order) {
  const extras = order.extras.length ? order.extras.join(", ") : "нет";
  return (
    `📋 <b>Заказ №${order.id}</b>\n` +
    `🧹 ${order.cleaning_name}, ${order.area} м²\n` +
    `📅 ${fmtDate(order.date)}, ${order.time}\n` +
    `➕ Допуслуги: ${escape(extras)}\n` +
    `📍 ${escape(order.address)}\n` +
    `👤 ${escape(order.name)}, ${escape(order.phone)}\n` +
    `💰 <b>${money(order.price)}</b>`
  );
}
