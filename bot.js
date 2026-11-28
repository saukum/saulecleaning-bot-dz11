// Точка входа: Telegram-бот клининговой компании «ЧистоДом» (grammY + OpenRouter).
import { run, sequentialize } from "@grammyjs/runner";
import { Bot, session } from "grammy";
import "./ai.js"; // при импорте проверяется, что промпт совпадает с config.js
import * as config from "./config.js";
import * as db from "./db.js";
import { chat } from "./handlers/chat.js";
import { menu } from "./handlers/menu.js";
import { order } from "./handlers/order.js";

if (!config.TELEGRAM_BOT_TOKEN) {
  console.error("Не задан TELEGRAM_BOT_TOKEN. Создайте файл .env по образцу .env.example");
  process.exit(1);
}
if (!config.OPENROUTER_API_KEY) {
  console.warn("OPENROUTER_API_KEY не задан: ИИ-консультант отвечать не будет");
}

db.initDb();

const bot = new Bot(config.TELEGRAM_BOT_TOKEN);

// Все сообщения бота — с HTML-разметкой (ответы ИИ экранируются)
bot.api.config.use((prev, method, payload, signal) => {
  if ((method === "sendMessage" || method === "editMessageText") && payload.parse_mode === undefined) {
    payload = { ...payload, parse_mode: "HTML" };
  }
  return prev(method, payload, signal);
});

// Обновления разных чатов идут параллельно, внутри одного чата — по очереди
bot.use(sequentialize((ctx) => ctx.chat?.id?.toString() ?? ctx.from?.id?.toString()));
bot.use(session({ initial: () => ({ step: null, order: {}, draft: null }) }));

// порядок важен: меню → сценарий заказа кнопками → свободный текст (JSON-заявка / ИИ)
bot.use(menu);
bot.use(order);
bot.use(chat);

bot.catch((err) => {
  console.error("Ошибка обработчика:", err.error);
  err.ctx.reply("Что-то пошло не так. Попробуйте ещё раз или нажмите /start.").catch(() => {});
});

await bot.api.setMyCommands([
  { command: "start", description: "Главное меню" },
  { command: "order", description: "Заказать уборку" },
  { command: "prices", description: "Цены" },
  { command: "orders", description: "Мои заказы" },
  { command: "cancel", description: "Отменить оформление заказа" },
]);

const me = await bot.api.getMe();
console.log(`Бот запущен: @${me.username}. Для остановки нажмите Ctrl+C`);

const runner = run(bot);
const stop = () => {
  if (runner.isRunning()) runner.stop();
  console.log("Бот остановлен");
};
process.once("SIGINT", stop);
process.once("SIGTERM", stop);
