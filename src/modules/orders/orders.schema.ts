import {
  pgSchema,
  text,
  integer,
  timestamp,
  uuid,
  jsonb,
} from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для заказов
export const ordersSchema = pgSchema("orders");

// Таблица заголовков заказов
export const orders = ordersSchema.table("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id").notNull(), // Плоская связь с модулем users
  status: text("status").default("pending").notNull(), // 'pending', 'paid', 'confirmed', 'shipped', 'delivered', 'cancelled'
  totalPrice: integer("total_price").notNull(), // Сумма товаров в центах
  shippingCost: integer("shipping_cost"), // Стоимость доставки Почтой России в центах (заполняется после расчёта Саги)
  finalAmount: integer("final_amount"), // Итоговая сумма к оплате (totalPrice + shippingCost) в центах
  invoiceId: uuid("invoice_id"), // Плоская связь с модулем billing (ID выставленного счета)
  trackingNumber: text("tracking_number"), // Трек-номер отправления (заполняется вендором при отгрузке)

  // ИСПРАВЛЕНИЕ: Изменили тип с text на jsonb для хранения структурированного адреса
  shippingAddress: jsonb("shipping_address").notNull(),
  pickupAddress: jsonb("pickup_address").notNull(),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

// Таблица состава заказов (позиции)
export const orderItems = ordersSchema.table("order_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  orderId: uuid("order_id")
    .references(() => orders.id, { onDelete: "cascade" })
    .notNull(), // ВнуInternal связь разрешена
  productId: uuid("product_id").notNull(), // Плоская связь с модулем catalog
  vendorId: uuid("vendor_id").notNull(), // Плоская связь с модулем users (для выплат вендорам)
  productTitle: text("product_title").default("Товар").notNull(), // Снапшот названия товара на момент покупки
  productImage: text("product_image"), // Снапшот главного изображения товара на момент покупки
  price: integer("price").notNull(), // Цена за единицу на момент покупки в центах
  quantity: integer("quantity").notNull(), // Количество товара
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
