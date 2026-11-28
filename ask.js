// Один запрос к модели, чтобы сравнивать ответы.
//   node ask.js "вопрос" --prompt old|prev|new [--reasoning on|off]
// old: системный промпт из ДЗ 9, без расчётов из кода.
// prev: промпт из ДЗ 10 (без правила про опоздание и перенос) плюс расчёты из кода.
// new: текущий промпт плюс суммы и даты, посчитанные кодом (как в боте).
// С --reasoning on печатается и текст рассуждения, если модель его вернула.
// За запуск делается ровно один запрос: без повторов, циклов и запасных моделей.
import { parseArgs } from "node:util";
import { buildOldSystemPrompt, completeOnce, consultantSystemPrompt, readPrevPrompt } from "./ai.js";
import * as config from "./config.js";

const USAGE = 'Запуск: node ask.js "вопрос" --prompt old|prev|new [--reasoning on|off]';

function fail(message) {
  console.error(`${message}\n${USAGE}`);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      prompt: { type: "string", default: "new" },
      reasoning: { type: "string", default: "off" },
    },
  });
} catch (err) {
  fail(`Не удалось разобрать параметры: ${err.message}`);
}

const { values, positionals } = args;
if (positionals.length !== 1 || !positionals[0].trim()) fail("Нужен ровно один вопрос в кавычках.");
if (!["old", "prev", "new"].includes(values.prompt)) fail("--prompt принимает только old, prev или new.");
if (!["on", "off"].includes(values.reasoning)) fail("--reasoning принимает только on или off.");
if (!config.OPENROUTER_API_KEY) fail("Не задан OPENROUTER_API_KEY в .env.");

const question = positionals[0].trim().slice(0, config.MAX_USER_TEXT_LENGTH);
const system =
  values.prompt === "old"
    ? buildOldSystemPrompt()
    : consultantSystemPrompt(question, [], { template: values.prompt === "prev" ? readPrevPrompt() : undefined });

console.log(`Модель:    ${config.ASK_MODEL}`);
console.log(`Промпт:    ${values.prompt}`);
console.log(`Reasoning: ${values.reasoning}`);
console.log(`Вопрос:    ${question}\n`);

const started = performance.now();
const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
try {
  const result = await completeOnce(
    [{ role: "system", content: system }, { role: "user", content: question }],
    {
      model: config.ASK_MODEL,
      reasoning: values.reasoning === "on",
      maxTokens: config.ASK_MAX_TOKENS,
      timeout: config.ASK_TIMEOUT_MS,
    },
  );
  if (values.reasoning === "on") {
    console.log("Рассуждение:");
    console.log(`${result.reasoning || "(модель не вернула текст рассуждения)"}\n`);
  }
  console.log("Ответ:");
  console.log(result.answer || "(пустой ответ)");
  if (result.finishReason === "length") console.log("\n(ответ обрезан: закончился лимит токенов)");
  console.log(`\nВремя: ${seconds()} с`);
  console.log(`Токенов на reasoning: ${result.reasoningTokens ?? "модель не сообщила"}`);
} catch (err) {
  console.error(`Запрос не удался (${err?.status ?? err?.name}): ${err.message}`);
  if (err?.status === 429) console.error("Лимит бесплатной модели. Подождите и запустите ещё раз.");
  console.error(`Время: ${seconds()} с`);
  process.exitCode = 1;
}
