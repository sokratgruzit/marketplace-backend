import { pgSchema, text, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для финансовых операций
export const billingSchema = pgSchema("billing");

// 1. Таблица счетов (Invoices)
export const invoices = billingSchema.table("invoices", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id").unique().notNull(), // Плоская связь с модулем orders
  userId: uuid("user_id").notNull(), // Плоская связь с модулем users
  amount: integer("amount").notNull(), // Сумма счета в центах
  status: text("status").default("unpaid").notNull(), // 'unpaid', 'paid', 'refunded', 'failed'
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// НОВАЯ ТАБЛИЦА: Хранит сплиты по вендорам внутри модуля billing для изоляции
export const vendorInvoiceSplits = billingSchema.table(
  "vendor_invoice_splits",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    invoiceId: uuid("invoice_id")
      .references(() => invoices.id, { onDelete: "cascade" })
      .notNull(),
    vendorId: uuid("vendor_id").notNull(), // Плоская связь
    amount: integer("amount").notNull(), // Доля вендора за этот товар/позицию в центах
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
);

// 2. Таблица транзакций (Финансовый аудит движений денег)
export const transactions = billingSchema.table("transactions", {
  id: uuid("id").defaultRandom().primaryKey(),
  invoiceId: uuid("invoice_id").references(() => invoices.id, {
    onDelete: "set null",
  }),
  type: text("type").notNull(), // 'charge' (списание), 'refund' (возврат), 'payout' (выплата вендору)
  amount: integer("amount").notNull(), // Сумма транзакции в центах
  gateway: text("gateway").default("stripe").notNull(), // 'stripe', 'paypal', 'simulation'
  gatewayTransactionId: text("gateway_transaction_id"), // ID транзакции из внешней платежки
  status: text("status").notNull(), // 'success', 'failed', 'pending'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

// 3. Таблица кошельков/балансов вендоров (Для выплат продавцам за доставленные товары)
export const vendorBalances = billingSchema.table("vendor_balances", {
  id: uuid("id").defaultRandom().primaryKey(),
  vendorId: uuid("vendor_id").unique().notNull(), // Плоская связь с модулем users (role: vendor)
  balance: integer("balance").default(0).notNull(), // Доступные к выводу средства в центах
  heldBalance: integer("held_balance").default(0).notNull(), // Замороженные средства (пока заказ в пути)
  commissionRate: integer('commission_rate').default(1500).notNull(), 
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
