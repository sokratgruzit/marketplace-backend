import dotenv from "dotenv";
import path from "path";

process.env.NODE_ENV = "test";

// Вызываем dotenv строго один раз, если переменные еще не сидят в памяти
if (!process.env.DATABASE_URL_MIGRATION) {
  dotenv.config({
    path: path.resolve(process.cwd(), ".env.test"),
  });
}

process.env.REDIS_PORT = process.env.REDIS_PORT || "6380";

console.log("🧪 Test Environment successfully initialized from .env.test");
