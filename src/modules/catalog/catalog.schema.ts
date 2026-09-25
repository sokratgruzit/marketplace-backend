import { pgSchema, text, integer, timestamp, uuid } from "drizzle-orm/pg-core";

// Привязываемся к изолированной физической схеме 'catalog' в Supabase
export const catalogSchema = pgSchema("catalog");

/**
 * Таблица категорий товаров
 */
export const categories = catalogSchema.table("categories", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").unique().notNull(),
  slug: text("slug").unique().notNull(),
  description: text("description"),
  parentId: uuid("parent_id"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * Таблица товаров маркетплейса
 */
export const products = catalogSchema.table("products", {
  id: uuid("id").defaultRandom().primaryKey(),
  vendorId: uuid("vendor_id").notNull(),
  categoryId: uuid("category_id").references(() => categories.id, {
    onDelete: "set null",
  }),
  title: text("title").notNull(),
  slug: text("slug").unique().notNull(),
  description: text("description"),
  price: integer("price").notNull(),
  mainImage: text("main_image"),
  // Вес товара в граммах (например, 500г = 500)
  weight: integer("weight").default(0).notNull(),
  // Габариты в миллиметрах для точности (например, 20см = 200)
  length: integer("length").default(0).notNull(),
  width: integer("width").default(0).notNull(),
  height: integer("height").default(0).notNull(),
  // ПРОДАКШЕН-СТАНДАРТ: Кэшированный доступный остаток для быстрой фильтрации на витрине
  availableStock: integer("available_stock").default(0).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
