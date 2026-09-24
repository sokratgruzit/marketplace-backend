import { pgSchema, text, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для заказов
export const ordersSchema = pgSchema("orders");

// Таблица заголовков заказов
export const orders = ordersSchema.table("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull(), // Плоская связь с модулем users
  status: text("status").default("pending").notNull(), // 'pending', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled'
  totalPrice: integer("total_price").notNull(), // Сумма всего заказа в центах
  shippingAddress: text("shipping_address").notNull(),
  pickupAddress: text("pickup_address").notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Таблица состава заказов (позиции)
export const orderItems = ordersSchema.table("order_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id")
    .references(() => orders.id, { onDelete: "cascade" })
    .notNull(), // Внутренняя связь разрешена
  productId: uuid("product_id").notNull(), // Плоская связь с модулем catalog
  vendorId: uuid("vendor_id").notNull(), // Плоская связь с модулем users (для выплат вендорам)
  price: integer("price").notNull(), // Цена за единицу на момент покупки в центах
  quantity: integer("quantity").notNull(), // Количество товара
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
