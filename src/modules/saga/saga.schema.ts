import { pgSchema, text, timestamp, uuid, jsonb } from "drizzle-orm/pg-core";

// Используем общую схему shared для сквозных инфраструктурных процессов
export const sharedSchema = pgSchema("shared");

export const sagaProcesses = sharedSchema.table("saga_processes", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id").notNull(), // Плоская связь с модулем заказов
  status: text("status").default("pending").notNull(), // 'pending', 'processing', 'completed', 'failed'
  currentStep: text("current_step").notNull(), // 'reserve_stock', 'issue_invoice', 'payment_pending', 'success'
  payload: jsonb("payload").notNull(), // Данные заказа: товары, цены, вендоры для воркера
  errorLog: text("error_log"), // Сюда запишем причину, если склад или оплата упадут
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
