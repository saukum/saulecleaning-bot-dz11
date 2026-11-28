// Расчёт стоимости заказа. Считает код, а не ИИ.
import { CLEANING_TYPES, EXTRAS, MIN_ORDER } from "./config.js";

/** 25000 -> '25 000 ₸' */
export function money(value) {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, " ") + " ₸";
}

/**
 * Площадь × тариф + допуслуги; но не меньше минимального заказа.
 * @returns {{lines: {title: string, amount: number}[], subtotal: number, total: number, minApplied: boolean}}
 */
export function calculatePrice(cleaningKey, area, extraKeys) {
  const cleaning = CLEANING_TYPES[cleaningKey];
  const lines = [
    {
      title: `${cleaning.name} уборка (${area} м² × ${money(cleaning.rate)})`,
      amount: area * cleaning.rate,
    },
  ];
  for (const key of extraKeys) {
    lines.push({ title: EXTRAS[key].name, amount: EXTRAS[key].price });
  }
  const subtotal = lines.reduce((sum, line) => sum + line.amount, 0);
  const total = Math.max(subtotal, MIN_ORDER);
  return { lines, subtotal, total, minApplied: total > subtotal };
}
