import { pgSchema, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Создаем и привязываемся к собственной физической схеме 'cart'
export const cartSchema = pgSchema("cart");

/**
 * Таблица элементов корзины покупателей
 */
export const cartItems = cartSchema.table("cart_items", {
  id: uuid("id").defaultRandom().primaryKey(),

  // Плоский ID покупателя (полная изоляция от схемы users)
  userId: uuid("user_id").notNull(),

  // Плоский ID товара (полная изоляция от схемы catalog)
  productId: uuid("product_id").notNull(),

  // Количество единиц товара в корзине
  quantity: integer("quantity").default(1).notNull(),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
