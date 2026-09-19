import { pgSchema, text, timestamp, jsonb, uuid } from "drizzle-orm/pg-core";

// Инициализируем привязку к физической схеме 'shared', которую мы создали в Supabase
export const sharedSchema = pgSchema("shared");

// Описываем таблицу outbox_events внутри схемы 'shared'
export const outboxEvents = sharedSchema.table("outbox_events", {
  // Уникальный ID события (UUID) для защиты от повторной обработки
  id: uuid("id").defaultRandom().primaryKey(),

  // Имя модуля-отправителя, например 'orders' или 'billing'
  module: text("module").notNull(),

  // Имя события, например 'order.created'
  eventName: text("event_name").notNull(),

  // Сами данные события (JSONB — быстрый бинарный JSON в PostgreSQL)
  payload: jsonb("payload").notNull(),

  // Статус обработки: unprocessed, processed, failed
  status: text("status").default("unprocessed").notNull(),

  // Количество неудачных попыток отправки (для Retry Policy)
  attempts: text("attempts").default("0").notNull(),

  // Метка времени, когда событие было записано в базу данных
  createdAt: timestamp("created_at").defaultNow().notNull(),

  // Метка времени, когда событие было успешно обработано
  processedAt: timestamp("processed_at"),
});
