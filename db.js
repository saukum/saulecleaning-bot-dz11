// Хранение заказов в SQLite (data/orders.db). Используется встроенный модуль node:sqlite.
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DB_PATH } from "./config.js";
import { nowLocal } from "./dates.js";

/** Выбранные дата и время уже заняты другим заказом. */
export class SlotTakenError extends Error {}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS orders (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL,
    cleaning_key  TEXT    NOT NULL,
    cleaning_name TEXT    NOT NULL,
    date          TEXT    NOT NULL,          -- YYYY-MM-DD
    time          TEXT    NOT NULL,          -- HH:MM
    area          INTEGER NOT NULL,
    extras        TEXT    NOT NULL,          -- JSON-список названий допуслуг
    price         INTEGER NOT NULL,
    name          TEXT    NOT NULL,
    address       TEXT    NOT NULL,
    phone         TEXT    NOT NULL,
    status        TEXT    NOT NULL DEFAULT 'active',  -- active / cancelled
    created_at    TEXT    NOT NULL
);
-- Один активный заказ на одну дату и время: защита от двойного бронирования
CREATE UNIQUE INDEX IF NOT EXISTS ux_orders_active_slot
    ON orders(date, time) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS ix_orders_user ON orders(user_id, status);
`;

let db;

export function initDb() {
  fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
  db = new DatabaseSync(DB_PATH);
  db.exec(SCHEMA);
}

/** Времена, которые уже заняты на указанную дату. */
export function busyTimes(dateIso) {
  const rows = db.prepare("SELECT time FROM orders WHERE date = ? AND status = 'active'").all(dateIso);
  return new Set(rows.map((r) => r.time));
}

/** Сохраняет заказ и возвращает его номер. Если слот занят — SlotTakenError. */
export function createOrder(o) {
  try {
    const res = db
      .prepare(
        `INSERT INTO orders (user_id, cleaning_key, cleaning_name, date, time, area,
                             extras, price, name, address, phone, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        o.userId, o.cleaningKey, o.cleaningName, o.date, o.time, o.area,
        JSON.stringify(o.extras), o.price, o.name, o.address, o.phone,
        nowLocal().toISOString().slice(0, 19) + "+05:00",
      );
    return Number(res.lastInsertRowid);
  } catch (err) {
    if (/UNIQUE constraint/i.test(String(err?.message))) throw new SlotTakenError();
    throw err;
  }
}

function parseRow(row) {
  return row ? { ...row, extras: JSON.parse(row.extras) } : null;
}

/** Активные предстоящие заказы пользователя (ближайшие первыми). */
export function getActiveOrders(userId, todayIsoDate) {
  const rows = db
    .prepare(
      `SELECT * FROM orders
       WHERE user_id = ? AND status = 'active' AND date >= ?
       ORDER BY date, time LIMIT 10`,
    )
    .all(userId, todayIsoDate);
  return rows.map(parseRow);
}

export function getOrder(orderId, userId) {
  return parseRow(db.prepare("SELECT * FROM orders WHERE id = ? AND user_id = ?").get(orderId, userId));
}

/** Отменяет активный заказ пользователя; слот освобождается. */
export function cancelOrder(orderId, userId) {
  const res = db
    .prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND user_id = ? AND status = 'active'")
    .run(orderId, userId);
  return res.changes > 0;
}
