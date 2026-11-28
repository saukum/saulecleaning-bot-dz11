// Настройки бота и бизнес-данные компании «ЧистоДом».
//
// Все цены, тарифы и контакты хранятся ТОЛЬКО здесь: из этого файла их берут
// и расчёт стоимости заказа, и сообщения бота, и проверка системного промпта.
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

export const BASE_DIR = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(BASE_DIR, ".env"), quiet: true });

// --- Ключи (из .env) ---------------------------------------------------------
export const TELEGRAM_BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN ?? "";
export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY ?? "";

// --- ИИ-консультант ----------------------------------------------------------
export const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";
// Модели перебираются по очереди при ошибке 429 (и других сбоях) или пустом ответе.
export const AI_MODELS = [
  "nvidia/nemotron-3-ultra-550b-a55b:free",
  "google/gemma-4-31b-it:free",
  "nvidia/nemotron-3.5-super-vl:free",
];
// Модель для ask.js: бесплатная, режим reasoning у неё можно включать и выключать.
export const ASK_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";
export const ASK_MAX_TOKENS = 6000; // с reasoning часть токенов уходит на рассуждение
export const ASK_TIMEOUT_MS = 180_000;
// Лимиты бота, когда reasoning включён (см. reasoning.js): рассуждение тратит токены и время
export const REASONING_MAX_TOKENS = 3000;
export const REASONING_TIMEOUT_MS = 90_000;
export const HISTORY_LIMIT = 10; // сколько последних сообщений диалога отправляем модели
export const AI_MAX_TOKENS = 800;
export const AI_TIMEOUT_MS = 45_000;
export const MAX_USER_TEXT_LENGTH = 1000; // длиннее — обрезаем (защита от «простыней»)

// --- Пути --------------------------------------------------------------------
export const DB_PATH = path.join(BASE_DIR, "data", "orders.db");
export const PROMPT_PATH = path.join(BASE_DIR, "prompts", "system_prompt.md");
export const EXTRACT_PROMPT_PATH = path.join(BASE_DIR, "prompts", "extract_prompt.md");
export const OLD_PROMPT_PATH = path.join(BASE_DIR, "prompts", "system_prompt_dz9.md");
// промпт из ДЗ 10: без правила про опоздание и перенос (для сравнения «было / стало»)
export const PREV_PROMPT_PATH = path.join(BASE_DIR, "prompts", "system_prompt_dz10.md");

// --- Время (Алматы, UTC+5) -----------------------------------------------------
export const TZ_OFFSET_HOURS = 5;

// --- Компания (всё вымышленное) ---------------------------------------------
// Эти значения должны совпадать с текстом prompts/system_prompt.md:
// при запуске ai.js сверяет с промптом цены и контакты и не даёт запустить бота при расхождении.
export const ASSISTANT_NAME = "Алия";
export const COMPANY_NAME = "ЧистоДом";
export const COMPANY_CITY = "Алматы";
export const COMPANY_ADDRESS = "ул. Абая, 100";
export const COMPANY_PHONE = "+7 (700) 555-00-11";
export const QUALITY_PHONE = "+7 (700) 555-00-12"; // менеджер по качеству (жалобы)
export const COMPANY_HOURS = "ежедневно, уборки с 09:00 до 21:00";
export const COMPANY_PAYMENT = "после уборки: наличными, картой или Kaspi";

// --- Виды уборки (rate — ₸ за 1 м²) -------------------------------------------
export const CLEANING_TYPES = {
  support: {
    name: "Поддерживающая",
    rate: 250,
    includes:
      "влажная уборка полов, пыль на открытых поверхностях, санузел, кухня снаружи, вынос мусора",
  },
  general: {
    name: "Генеральная",
    rate: 450,
    includes:
      "всё из поддерживающей + мытьё дверей, плинтусов, радиаторов, кухонных фасадов, " +
      "удаление известкового налёта, уборка под мебелью",
  },
  renovation: {
    name: "После ремонта",
    rate: 650,
    includes:
      "удаление строительной пыли, следов краски, клея и затирки, мытьё всех поверхностей",
  },
};

// --- Дополнительные услуги (price — ₸ за услугу) -------------------------------
export const EXTRAS = {
  windows: { name: "Мытьё окон", price: 5000 },
  fridge: { name: "Холодильник внутри", price: 3000 },
  oven: { name: "Духовка внутри", price: 3000 },
  balcony: { name: "Балкон", price: 4000 },
};

// --- Правила заказа ----------------------------------------------------------
export const MIN_ORDER = 10_000; // минимальная сумма заказа, ₸
export const AREA_MIN = 15;
export const AREA_MAX = 300; // допустимая площадь, м²
export const TIME_SLOTS = ["09:00", "12:00", "15:00", "18:00"];
export const DATE_BUTTONS_DAYS = 7; // сколько ближайших дней показываем кнопками
export const MAX_DAYS_AHEAD = 90; // дальше этого срока заказы не принимаем
