import { pgSchema, text, timestamp, uuid, boolean } from "drizzle-orm/pg-core";

// Регистрируем физическую кастомную схему в контексте Drizzle
export const usersSchema = pgSchema("users");

/**
 * Таблица пользователей маркетплейса (Клиенты, Продавцы, Админы)
 */
export const users = usersSchema.table("users", {
  id: uuid("id").defaultRandom().primaryKey(),
  email: text("email").unique().notNull(),
  passwordHash: text("password_hash").notNull(),
  name: text("name").notNull(),
  slug: text("slug").unique().notNull(),
  role: text("role").default("customer").notNull(), // 'customer', 'vendor', 'admin'
  avatarUrl: text("avatar_url"), // URL картинки, хранящейся в Supabase Storage / S3 бакете
  description: text("description"), // ПРОДАКШЕН-СТАНДАРТ: Описание «О себе» для клиентов или «О компании / Магазине» для вендоров
  passwordResetToken: text("password_reset_token"), // Токен сброса пароля
  passwordResetExpiresAt: timestamp("password_reset_expires_at"), // Время истечения действия токена сброса
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});

/**
 * Таблица токенов устройств для отправки Push-уведомлений (Mobile + Web Push)
 */
export const deviceTokens = usersSchema.table("device_tokens", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  token: text("token").notNull(),
  os: text("os").notNull(), // 'ios', 'android', 'web'
  createdAt: timestamp("created_at").defaultNow().notNull(),
});

/**
 * СИНХРОНИЗИРОВАНО С ФРОНТЕНДОМ: Таблица сохраненных адресов пользователей
 */
export const userAddresses = usersSchema.table("user_addresses", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .references(() => users.id, { onDelete: "cascade" })
    .notNull(),
  title: text("title").default("Мой адрес").notNull(), // Например: 'Дом', 'Работа'
  postalCode: text("postal_code").notNull(), // Почтовый индекс
  country: text("country").default("Россия").notNull(), // Страна
  region: text("region").notNull(), // Область / Регион
  city: text("city").notNull(), // Город
  street: text("street").notNull(), // Улица
  house: text("house").notNull(), // Дом
  flat: text("flat"), // Квартира / Офис
  formattedAddress: text("formatted_address"), // Полная строка адреса
  isDefault: boolean("is_default").default(false).notNull(), // Флаг адреса по умолчанию
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at").defaultNow().notNull(),
});
