import { pgSchema, text, timestamp, uuid } from "drizzle-orm/pg-core";

// Регистрируем физическую кастомную схему в контексте Drizzle
export const usersSchema = pgSchema("users");

/**
 * Таблица пользователей маркетплейса
 */
export const users = usersSchema.table("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique().notNull(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  slug: text("slug").unique().notNull(),
  role: text("role").default("customer").notNull(), // 'customer', 'vendor', 'admin'
  passwordResetToken: text("password_reset_token"), // Токен сброса пароля (уникальная строка/хэш)
  passwordResetExpiresAt: timestamp("password_reset_expires_at"), // Время истечения действия токена сброса
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/**
 * Таблица токенов устройств для отправки Push-уведомлений (Mobile + Web Push)
 */
export const deviceTokens = usersSchema.table("device_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),

  // ИСПРАВЛЕНИЕ: Для кастомных схем передаем саму таблицу в references вторым аргументом,
  // чтобы Drizzle Kit точно знал, в какой схеме искать родительский ID
  userId: uuid("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),

  token: text("token").notNull(),
  os: text("os").notNull(), // 'ios', 'android', 'web'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});
