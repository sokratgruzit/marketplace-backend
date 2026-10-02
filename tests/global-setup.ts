import dotenv from "dotenv";
import path from "path";
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";

// Загружаем переменные окружения из файла .env.test
dotenv.config({
  path: path.resolve(process.cwd(), ".env.test"),
});

import { clearTestRedis } from "./setup-redis";
import { clearTestDatabase } from "./setup-db";

export default async function globalSetup(): Promise<void> {
  console.log("🚀 Starting Global Test Setup...");

  const connectionString = process.env.DATABASE_URL_MIGRATION;
  if (!connectionString) {
    throw new Error("❌ DATABASE_URL_MIGRATION is not defined in globalSetup!");
  }

  // Принудительно накатываем структуру схем и таблиц на чистую локальную БД
  console.log(
    "📦 Applying Drizzle schema migrations to local test database...",
  );
  const migrationSql = postgres(connectionString, { max: 1, prepare: false });
  const migrationDb = drizzle(migrationSql);

  await migrate(migrationDb, { migrationsFolder: "./drizzle" });
  await migrationSql.end();
  console.log("✅ Schema migrations successfully applied.");

  // Указываем порт для тестового редиса
  process.env.REDIS_PORT = process.env.REDIS_PORT || "6380";

  // Очищаем Redis и созданные таблицы
  await Promise.all([clearTestRedis(), clearTestDatabase()]);

  console.log("🏁 Global Test Setup finished. Infrastructure is ready.");
}
