// ИИ: OpenRouter через пакет openai.
//  1) консультант — отвечает на вопросы клиентов (системный промпт prompts/system_prompt.md);
//  2) разбор заявки — отдельный запрос, который возвращает ТОЛЬКО JSON (prompts/extract_prompt.md).
//
// В системном промпте подставляется только {TODAY}, а цены и контакты при запуске сверяются
// с config.js: если они расходятся с расчётом заказа, бот не запустится.
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import OpenAI from "openai";
import * as config from "./config.js";
import { addDays, todayIso, todayText, weekdayIndex } from "./dates.js";
import { buildFacts } from "./facts.js";

export const FALLBACK_REPLY =
  "Извините, сейчас консультант временно недоступен. Пожалуйста, воспользуйтесь кнопками " +
  `меню или позвоните нам: ${config.COMPANY_PHONE} (${config.COMPANY_HOURS}).`;

const num = (text) => Number(String(text).replace(/\D/g, ""));

/** Сверяет цены и контакты в тексте промпта с config.js (по ним же считается заказ). */
export function checkPromptMatchesConfig(template) {
  const errors = [];
  const sorted = (arr) => [...arr].sort((a, b) => a - b);
  const same = (a, b) => JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));

  // тарифы за м²
  const rates = new Set([...template.matchAll(/([\d ]+)\s*₸\/м²/g)].map((m) => num(m[1])));
  const expectedRates = new Set(Object.values(config.CLEANING_TYPES).map((c) => c.rate));
  if (!same([...rates], [...expectedRates])) {
    errors.push(`тарифы за м²: в промпте ${sorted(rates)}, в config ${sorted(expectedRates)}`);
  }

  // допуслуги: строки вида «- Мытьё окон — 5 000 ₸» между «Дополнительные услуги» и минимальным заказом
  const block = /Дополнительные услуги:([\s\S]*?)Минимальная стоимость/.exec(template);
  const extras = block ? [...block[1].matchAll(/—\s*([\d ]+)\s*₸/g)].map((m) => num(m[1])) : [];
  const expectedExtras = Object.values(config.EXTRAS).map((e) => e.price);
  if (!same(extras, expectedExtras)) {
    errors.push(`допуслуги: в промпте ${sorted(extras)}, в config ${sorted(expectedExtras)}`);
  }

  // минимальный заказ
  const min = /Минимальная стоимость заказа\s*—\s*([\d ]+)\s*₸/.exec(template);
  if (!min || num(min[1]) !== config.MIN_ORDER) {
    errors.push(`минимальный заказ: в промпте ${min ? min[1].trim() : "не найден"}, в config ${config.MIN_ORDER}`);
  }

  // арифметика в примерах («60 × 450 = 27 000»)
  for (const [, a, b, total] of template.matchAll(/(\d+)\s*×\s*(\d+)\s*=\s*([\d ]+)\s*₸/g)) {
    if (Number(a) * Number(b) !== num(total)) errors.push(`пример расчёта неверен: ${a} × ${b} = ${total.trim()}`);
  }

  // контакты
  for (const [label, value] of [
    ["телефон", config.COMPANY_PHONE],
    ["телефон по качеству", config.QUALITY_PHONE],
    ["адрес", config.COMPANY_ADDRESS],
  ]) {
    if (!template.includes(value)) errors.push(`${label} из config не найден в промпте: ${value}`);
  }

  // не должно остаться неизвестных полей, кроме {TODAY}
  const unknown = [...new Set([...template.matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].filter((x) => x !== "TODAY");
  if (unknown.length) errors.push(`неизвестные поля в промпте: ${unknown.sort()}`);

  if (errors.length) throw new Error("Системный промпт не совпадает с config.js:\n- " + errors.join("\n- "));
}

export const PROMPT_TEMPLATE = fs.readFileSync(config.PROMPT_PATH, "utf-8");
checkPromptMatchesConfig(PROMPT_TEMPLATE);
const EXTRACT_TEMPLATE = fs.readFileSync(config.EXTRACT_PROMPT_PATH, "utf-8");

const EXAMPLES_RE = /\n*<примеры>[\s\S]*?<\/примеры>\s*/;

/** Промпт без блока <примеры> (для сравнения в test_cases.md). */
export function stripExamples(template) {
  return template.replace(EXAMPLES_RE, "\n");
}

/** Системный промпт с сегодняшней датой (дата подставляется при каждом запросе). */
export function buildSystemPrompt({ withExamples = true, template = PROMPT_TEMPLATE } = {}) {
  const text = withExamples ? template : stripExamples(template);
  return text.replaceAll("{TODAY}", todayText());
}

/** Системный промпт консультанта плюс суммы и даты, посчитанные кодом для этого сообщения. */
export function consultantSystemPrompt(userText, pastUserTexts = [], { template } = {}) {
  const facts = buildFacts(userText, pastUserTexts);
  const prompt = buildSystemPrompt({ template });
  return facts ? `${prompt}\n\n${facts}` : prompt;
}

/** Промпт из ДЗ 10, до правила про опоздание и перенос (для сравнения в ask.js). */
export const readPrevPrompt = () => fs.readFileSync(config.PREV_PROMPT_PATH, "utf-8");

/** Ближайшая суббота после сегодняшнего дня (для примера в промпте разбора заявки). */
function nextSaturdayIso() {
  const today = todayIso();
  return addDays(today, ((5 - weekdayIndex(today) + 7) % 7) || 7);
}

function buildExtractPrompt() {
  return EXTRACT_TEMPLATE.replaceAll("{TODAY}", todayText())
    .replaceAll("{TODAY_ISO}", todayIso())
    .replaceAll("{NEXT_SATURDAY}", nextSaturdayIso());
}

const client = new OpenAI({
  baseURL: config.OPENROUTER_BASE_URL,
  apiKey: config.OPENROUTER_API_KEY || "missing",
  timeout: config.AI_TIMEOUT_MS,
  maxRetries: 0, // переключаемся на другую модель сами
  defaultHeaders: { "X-Title": "ChistoDom Telegram Bot" },
});

// История диалога в памяти: userId -> последние сообщения
const history = new Map();

/** Убирает «мысли» модели и остатки Markdown (в боте ответы идут обычным текстом). */
function clean(text) {
  if (!text) return "";
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .trim();
}

/**
 * Один запрос к моделям по очереди: при ошибке (в том числе 429) или пустом ответе
 * берём следующую модель. Возвращает { text, model, reasoningTokens } или null, если не ответила ни одна.
 * reasoning: true | false — включить или выключить рассуждение; без него решает сама модель.
 */
export async function completeWithFallback(
  messages,
  { temperature = 0.4, maxTokens = config.AI_MAX_TOKENS, reasoning } = {},
) {
  const request = { messages, max_tokens: maxTokens, temperature };
  const options = {};
  if (typeof reasoning === "boolean") request.reasoning = { enabled: reasoning };
  if (reasoning) {
    request.max_tokens = Math.max(maxTokens, config.REASONING_MAX_TOKENS);
    options.timeout = config.REASONING_TIMEOUT_MS;
  }

  for (const model of config.AI_MODELS) {
    let response;
    try {
      response = await client.chat.completions.create({ model, ...request }, options);
    } catch (err) {
      console.warn(`Модель ${model} недоступна (${err?.status ?? "?"} ${err?.name}), пробую следующую`);
      continue;
    }
    const text = response?.choices?.[0]?.message?.content ?? "";
    if (!clean(text)) {
      console.warn(`Модель ${model} вернула пустой ответ, пробую следующую`);
      continue;
    }
    return { text, model, reasoningTokens: response.usage?.completion_tokens_details?.reasoning_tokens ?? null };
  }
  console.error("Все модели недоступны");
  return null;
}

/** Системный промпт из ДЗ 9 (для сравнения в ask.js). */
export function buildOldSystemPrompt() {
  return fs.readFileSync(config.OLD_PROMPT_PATH, "utf-8").replaceAll("{TODAY}", todayText());
}

/**
 * Ровно один запрос к одной модели, без повторов и перебора (для ask.js).
 * reasoning: true | false — включить или выключить режим рассуждения модели.
 * @returns {Promise<{answer: string, reasoning: string, reasoningTokens: number | null, finishReason: string | null}>}
 */
export async function completeOnce(messages, { model, reasoning, maxTokens, timeout }) {
  const response = await client.chat.completions.create(
    { model, messages, max_tokens: maxTokens, temperature: 0.4, reasoning: { enabled: reasoning } },
    { timeout },
  );
  const choice = response?.choices?.[0];
  if (!choice) throw new Error(response?.error?.message ?? "модель не вернула ответ");
  return {
    answer: clean(choice.message?.content),
    reasoning: String(choice.message?.reasoning ?? "").trim(), // текст рассуждения (поле OpenRouter)
    reasoningTokens: response.usage?.completion_tokens_details?.reasoning_tokens ?? null,
    finishReason: choice.finish_reason ?? null,
  };
}

/** Отправляет вопрос клиента консультанту. Возвращает ответ или вежливое сообщение при сбое. */
export async function askAi(userId, userText, { reasoning } = {}) {
  const userMsg = { role: "user", content: userText.slice(0, config.MAX_USER_TEXT_LENGTH) };
  const past = history.get(userId) ?? [];

  // последние HISTORY_LIMIT сообщений диалога (включая новое); начинаем с реплики клиента
  const context = [...past, userMsg].slice(-config.HISTORY_LIMIT);
  while (context.length && context[0].role !== "user") context.shift();

  const pastUserTexts = past.filter((m) => m.role === "user").map((m) => m.content);
  const system = consultantSystemPrompt(userMsg.content, pastUserTexts);
  const result = await completeWithFallback([{ role: "system", content: system }, ...context], { reasoning });
  if (!result) return FALLBACK_REPLY;

  const answer = clean(result.text);
  history.set(userId, [...past, userMsg, { role: "assistant", content: answer }].slice(-config.HISTORY_LIMIT));
  console.log(`Ответ получен от модели ${result.model} (токенов на reasoning: ${result.reasoningTokens ?? "нет данных"})`);
  return answer;
}

// --- Приём заявки через JSON --------------------------------------------------
export const ORDER_FIELDS = ["service", "date", "time", "area", "extras", "name", "address", "phone"];

/**
 * Достаёт JSON-объект из ответа модели: убирает «мысли», обёртку ```json ... ```
 * и лишний текст вокруг. Бросает ошибку, если JSON получить не удалось.
 */
export function parseModelJson(text) {
  let body = String(text ?? "").replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(body);
  if (fenced) body = fenced[1].trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("в ответе нет JSON-объекта");
  const data = JSON.parse(body.slice(start, end + 1));
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("JSON не является объектом");
  }
  // оставляем только известные поля; отсутствующие и пустые считаем null
  const result = {};
  for (const field of ORDER_FIELDS) {
    const v = data[field];
    result[field] = v === undefined || v === "" || (Array.isArray(v) && v.length === 0) ? null : v;
  }
  return result;
}

const EXTRACT_ATTEMPTS = 2;

/**
 * Отдельный запрос к модели: разобрать сообщение клиента в JSON с полями заявки.
 * @param {string} text сообщение клиента
 * @param {string[]} waitingFor названия полей, которые бот сейчас ждёт от клиента (подсказка модели)
 * @returns {Promise<{ok: true, data: object, model: string} | {ok: false, reason: "unavailable" | "not_json", detail?: string}>}
 */
export async function extractOrder(text, waitingFor = [], { reasoning } = {}) {
  const hint = waitingFor.length ? `(Бот ждёт от клиента: ${waitingFor.join(", ")}.)\n` : "";
  const messages = [
    { role: "system", content: buildExtractPrompt() },
    { role: "user", content: `${hint}Сообщение: ${text.slice(0, config.MAX_USER_TEXT_LENGTH)}` },
  ];

  let detail = "";
  for (let attempt = 1; attempt <= EXTRACT_ATTEMPTS; attempt++) {
    const result = await completeWithFallback(messages, { temperature: 0, maxTokens: 500, reasoning });
    if (!result) return { ok: false, reason: "unavailable" };
    try {
      return { ok: true, data: parseModelJson(result.text), model: result.model };
    } catch (err) {
      detail = err.message;
      console.warn(`Модель ${result.model} вернула не JSON (попытка ${attempt}/${EXTRACT_ATTEMPTS}): ${detail}`);
    }
  }
  return { ok: false, reason: "not_json", detail };
}

// node ai.js — показать итоговый системный промпт (с сегодняшней датой)
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(buildSystemPrompt());
}
