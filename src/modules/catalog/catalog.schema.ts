import { pgSchema, text, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Привязываемся к изолированной физической схеме 'catalog' в Supabase
export const catalogSchema = pgSchema("catalog");

/**
 * Таблица категорий товаров
 */
export const categories = catalogSchema.table("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").unique().notNull(),
  parentId: uuid("parent_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Таблица товаров маркетплейса
 */
export const products = catalogSchema.table("products", {
  id: uuid("id").defaultRandom().primaryKey(),

  // ПОЛНАЯ ИЗОЛЯЦИЯ: Больше нет жесткой связи .references(() => users.id)
  // Теперь это просто независимое поле данных, хранящее ID владельца товара
  vendorId: uuid("vendor_id").notNull(),

  // Внутренняя связь внутри модуля каталога разрешена и остается через references
  categoryId: uuid("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),

  title: text("title").notNull(),
  description: text("description"),
  price: integer("price").notNull(), // Цена в копейках/центах
  mainImage: text("main_image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
