import { pgSchema, text, timestamp, uuid, jsonb } from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для арбитража в Supabase
export const disputesSchema = pgSchema("disputes");

/**
 * Таблица заголовков диспутов (Disputes Ledger)
 */
export const disputes = disputesSchema.table("disputes", {
  // Уникальный ID спора
  id: uuid("id").defaultRandom().primaryKey(),

  // Плоский ID заказа (полная изоляция от схемы orders)
  orderId: uuid("order_id").notNull(),

  // Плоский ID истца / покупателя (полная изоляция от схемы users)
  claimantId: uuid("claimant_id").notNull(),

  // Плоский ID ответчика / продавца (полная изоляция от схемы users)
  vendorId: uuid("vendor_id").notNull(),

  // Причина открытия спора: 'not_received', 'damaged_goods', 'wrong_item', 'wrong_quantity'
  reason: text("reason").notNull(),

  // Текстовое описание претензии от покупателя
  description: text("description").notNull(),

  // Статус жизненного цикла спора: 'opened', 'under_review', 'resolved_refund', 'resolved_payout'
  status: text("status").default("opened").notNull(),

  // Итоговый текстовый вердикт, вынесенный арбитром маркетплейса
  resolutionSummary: text("resolution_summary"),

  // Плоский ID администратора-арбитра, закрывшего кейс (полная изоляция от схемы users)
  arbiterId: uuid("arbiter_id"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/**
 * Таблица истории сообщений чата диспутов (Dispute Chat)
 */
export const disputeMessages = disputesSchema.table("dispute_messages", {
  id: uuid("id").defaultRandom().primaryKey(),

  // Внутренняя связь модуля разрешена — каскадно удаляем сообщения при очистке спора
  disputeId: uuid("dispute_id")
    .references(() => disputes.id, { onDelete: "cascade" })
    .notNull(),

  // Плоский ID автора сообщения: покупатель, продавец или админ (полная изоляция)
  senderId: uuid("sender_id").notNull(),

  // Текст сообщения в чате
  message: text("message").notNull(),

  // ПРОДАКШЕН-СТАНДАРТ: Хранилище плоских URL-ссылок на медиа-доказательства (фото/видео из S3)
  attachments: jsonb("attachments")
    .default(sql`'[]'::jsonb`)
    .notNull(),

  createdAt: timestamp("created_at").defaultNow().notNull(),
});

import { sql } from "drizzle-orm"; // Импортируем sql для дефолтного значения jsonb массива
