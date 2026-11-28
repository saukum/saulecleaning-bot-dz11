// Сравнение ответов с выключенным и включённым рассуждением.
//   node compare.js             6 запросов к OpenRouter, результат дописывается в comparison.md
//   node compare.js --dry-run   только показать вопросы и системный промпт, без запросов
//
// Вопросы берутся из раздела «Трудные вопросы» в test_cases.md (строки 2а и 2б — один вопрос).
// Системный промпт — как у консультанта в боте: prompts/system_prompt.md плюс данные от системы.
// Без повторов и запасных моделей: каждый вопрос отправляется ровно по разу на каждый режим.
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { consultantSystemPrompt } from "./ai.js";
import * as config from "./config.js";
import { todayText } from "./dates.js";

const MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free"; // бесплатная, поддерживает effort none и high
const EFFORTS = ["none", "high"];
const TEMPERATURE = 0.4;
const MAX_TOKENS = 8000;
const TIMEOUT_MS = 180_000;
const PAUSE_MS = 5000;

const CASES_PATH = path.join(config.BASE_DIR, "test_cases.md");
const OUT_PATH = path.join(config.BASE_DIR, "comparison.md");
const HEADING = "## Трудные вопросы: reasoning none и high";

function fail(message) {
  console.error(message);
  process.exit(1);
}

/** Вопросы из таблицы раздела «Трудные вопросы»; строки с одним номером склеиваются. */
function readQuestions() {
  const text = fs.readFileSync(CASES_PATH, "utf-8");
  const section = text.split(/^## /m).find((part) => part.startsWith("Трудные вопросы"));
  if (!section) fail("В test_cases.md нет раздела «Трудные вопросы».");

  const questions = new Map();
  for (const line of section.split(/\r?\n/)) {
    const cells = line.split("|").map((c) => c.trim());
    const number = /^(\d+)[а-я]?$/.exec(cells[1] ?? "")?.[1];
    if (!number) continue;
    const part = cells[2].replace(/\s*\(сразу после [^)]*\)/, "");
    questions.set(number, questions.has(number) ? `${questions.get(number)} ${part}` : part);
  }
  return [...questions].map(([number, question]) => ({ number, question }));
}

/** Один запрос. Ошибки не бросает: они попадают в отчёт. */
async function ask(system, question, effort) {
  const started = performance.now();
  const seconds = () => ((performance.now() - started) / 1000).toFixed(1);
  try {
    const response = await fetch(`${config.OPENROUTER_BASE_URL}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json",
        "X-Title": "ChistoDom Telegram Bot",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: system },
          { role: "user", content: question },
        ],
        temperature: TEMPERATURE,
        max_tokens: MAX_TOKENS,
        reasoning: { effort },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const data = await response.json().catch(() => null);
    const choice = data?.choices?.[0];
    if (!response.ok || !choice) {
      throw new Error(`HTTP ${response.status}: ${data?.error?.message ?? "модель не вернула ответ"}`);
    }
    return {
      seconds: seconds(),
      answer: choice.message?.content?.trim() ?? "",
      reasoning: choice.message?.reasoning?.trim() ?? "",
      usage: data.usage ?? {},
      finishReason: choice.finish_reason ?? null,
    };
  } catch (err) {
    return { seconds: seconds(), error: err.message, answer: "", reasoning: "", usage: {}, finishReason: null };
  }
}

const cell = (text) => String(text).replaceAll("|", "\\|").replace(/\r?\n/g, "<br>");

function report(results) {
  const rows = results.map((r) => {
    let answer = r.error ? `ОШИБКА: ${r.error}` : r.answer || "(пустой ответ)";
    if (r.finishReason === "length") answer += "\n(обрезано: закончился лимит токенов)";
    const u = r.usage;
    const values = [
      r.number, r.question, r.effort, answer, r.seconds,
      u.prompt_tokens ?? "—", u.completion_tokens ?? "—",
      u.completion_tokens_details?.reasoning_tokens ?? "—", u.total_tokens ?? "—",
      r.reasoning ? `${r.reasoning.length} симв., ниже (${r.number}, ${r.effort})` : "пусто",
    ];
    return `| ${values.map(cell).join(" | ")} |`;
  });

  const details = results.map(
    (r) =>
      `### Рассуждение: вопрос ${r.number}, effort ${r.effort}\n\n` +
      (r.reasoning ? `~~~~text\n${r.reasoning}\n~~~~` : "Поле `message.reasoning` пустое."),
  );

  return [
    HEADING,
    `Дата прогона: ${todayText()}. Модель: \`${MODEL}\`, temperature ${TEMPERATURE}, max_tokens ${MAX_TOKENS}. ` +
      "Системный промпт: `prompts/system_prompt.md` плюс данные от системы, как в боте.",
    [
      "| № | Вопрос | effort | Ответ | Время, с | Токены: вход | выход | из них reasoning | всего | message.reasoning |",
      "|---|---|---|---|---|---|---|---|---|---|",
      ...rows,
    ].join("\n"),
    ...details,
  ].join("\n\n") + "\n";
}

const dryRun = process.argv.includes("--dry-run");
const questions = readQuestions();
if (questions.length !== 3) fail(`Ожидалось 3 вопроса, найдено ${questions.length}.`);

if (dryRun) {
  for (const { number, question } of questions) {
    console.log(`=== Вопрос ${number}: ${question}\n`);
    console.log(`${consultantSystemPrompt(question)}\n`);
  }
  process.exit(0);
}

if (!config.OPENROUTER_API_KEY) fail("Не задан OPENROUTER_API_KEY в .env.");
const original = fs.existsSync(OUT_PATH) ? fs.readFileSync(OUT_PATH, "utf-8") : "# Сравнение\n";
if (original.includes(HEADING)) {
  fail(`В comparison.md уже есть раздел «${HEADING.slice(3)}». Чтобы повторить прогон, сначала удалите его.`);
}
const separator = original.endsWith("\n") ? "\n" : "\n\n";

const results = [];
for (const { number, question } of questions) {
  const system = consultantSystemPrompt(question);
  for (const effort of EFFORTS) {
    if (results.length) await sleep(PAUSE_MS);
    console.log(`Запрос ${results.length + 1} из ${questions.length * EFFORTS.length}: вопрос ${number}, effort ${effort}`);
    const result = await ask(system, question, effort);
    console.log(result.error ? `  ошибка за ${result.seconds} с: ${result.error}` : `  ответ за ${result.seconds} с`);
    results.push({ number, question, effort, ...result });
    // сохраняем после каждого запроса, чтобы не потерять полученное при сбое
    fs.writeFileSync(OUT_PATH, original + separator + report(results), "utf-8");
  }
}
console.log(`Готово: ${OUT_PATH}`);
