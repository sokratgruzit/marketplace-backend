import { pgSchema, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Создаем изолированную физическую схему для складского учета
export const inventorySchema = pgSchema("inventory");

// Таблица остатков товаров на складе
export const inventories = inventorySchema.table("inventories", {
  id: uuid("id").defaultRandom().primaryKey(),
  productId: uuid("product_id").unique().notNull(), // Плоская связь с модулем catalog
  stock: integer("stock").default(0).notNull(), // Доступное физическое количество на складе
  reserved: integer("reserved").default(0).notNull(), // Забронировано под оформляемые заказы
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
