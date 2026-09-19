import { pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для логов уведомлений
export const notificationsSchema = pgSchema("notifications");

// Таблица истории уведомлений (Notification Logs)
export const notificationLogs = notificationsSchema.table("notification_logs", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull(), // Плоская связь с модулем users
  channel: text("channel").notNull(), // 'email', 'push', 'sms'
  recipient: text("recipient").notNull(), // email адрес, номер телефона или девайс-токен
  title: text("title").notNull(),
  body: text("body").notNull(),
  status: text("status").default("pending").notNull(), // 'pending', 'sent', 'failed'
  referenceId: uuid("reference_id"), // UUID сущности (заказа/счета), вызвавшей уведомление
  errorMessage: text("error_message"), // Текст ошибки от стороннего шлюза при сбое
  createdAt: timestamp("created_at").defaultNow().notNull(),
  sentAt: timestamp("sent_at"),
});
