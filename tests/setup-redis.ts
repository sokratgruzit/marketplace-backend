import Redis from "ioredis";

/**
 * Полностью очищает тестовую базу данных Redis перед прогоном тестов.
 * Использует команду FLUSHDB, чтобы стереть все ключи и очереди BullMQ на порту 6380.
 */
export async function clearTestRedis(): Promise<void> {
  const port = parseInt(process.env.REDIS_PORT || "6380", 10);
  const host = process.env.REDIS_HOST || "127.0.0.1";

  const redis = new Redis({
    port,
    host,
    maxRetriesPerRequest: null, // Требование BullMQ
  });

  try {
    await redis.flushdb();
    console.log("🧹 Test Redis (6380) successfully flushed.");
  } catch (error) {
    console.error("❌ Failed to flush Test Redis:", error);
    throw error;
  } finally {
    redis.disconnect();
  }
}
