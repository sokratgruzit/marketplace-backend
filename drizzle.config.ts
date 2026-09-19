import { defineConfig } from "drizzle-kit";
import dotenv from "dotenv";

// Загружаем переменные окружения, чтобы получить URL базы данных
dotenv.config();

export default defineConfig({
  // Указываем паттерн, по которому Drizzle найдет все файлы схем в модулях
  schema: "./src/**/*.schema.ts",

  // Папка, куда будут генерироваться файлы миграций (SQL)
  out: "./drizzle",

  // Задаем диалект базы данных
  dialect: "postgresql",

  // Конфигурация подключения для утилиты миграций
  dbCredentials: {
    url: process.env.DATABASE_URL_MIGRATION || "",
  },

  // Включаем строгий режим для безопасности изменений
  strict: true,
  verbose: true,
});
