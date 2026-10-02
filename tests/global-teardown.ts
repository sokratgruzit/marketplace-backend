import dotenv from "dotenv";
import path from "path";

dotenv.config({
  path: path.resolve(process.cwd(), ".env.test"),
});

export default async function globalTeardown(): Promise<void> {
  console.log("\n🛑 Shutting down global test resources...");

  try {
    const { db } = await import("../src/config/database");
    const { redisConnection } = await import("../src/config/redis");
    const { eventBus } = await import("../src/shared/event-bus");
    const { notificationsController } =
      await import("../src/modules/notifications/notifications.controller");

    // Импортируем изолированные функции закрытия очереди и воркера Саги
    const { closeOrderSagaQueue } =
      await import("../src/modules/saga/saga.queue");
    const { closeOrderSagaWorker } =
      await import("../src/modules/saga/saga.worker");

    // 1. Безопасно останавливаем фоновый воркер Саги BullMQ
    console.log("🔌 Closing OrderSagaWorker...");
    await closeOrderSagaWorker();
    console.log("✅ OrderSagaWorker successfully closed.");

    // 2. Безопасно тушим инстанс очереди Саги BullMQ, если он создавался
    console.log("🔌 Closing OrderSagaQueue...");
    await closeOrderSagaQueue();
    console.log("✅ OrderSagaQueue successfully closed.");

    // 3. Закрываем дублированный Pub/Sub сокет контроллера уведомлений
    console.log("🔌 Closing NotificationsController subscriber...");
    await notificationsController.close();
    console.log("✅ NotificationsController subscriber successfully closed.");

    // 4. Закрываем BullMQ воркеры и очереди глобальной шины событий
    console.log("🔌 Closing EventBus infrastructure...");
    await eventBus.close();
    console.log("✅ EventBus successfully closed.");

    // 5. Извлекаем низкоуровневый клиент из Drizzle и закрываем пул соединений
    console.log("🔌 Closing PostgreSQL connection pool...");
    if (db.$client && typeof db.$client.end === "function") {
      await db.$client.end({ timeout: 2 });
    }
    console.log("✅ PostgreSQL pool successfully closed.");

    // 6. Закрываем клиентское соединение с Redis
    console.log("🔌 Closing Redis connection pool...");
    await redisConnection.quit();
    console.log("✅ Redis connection successfully closed.");
  } catch (error) {
    console.error("❌ Error during global teardown resource cleanup:", error);
  }

  console.log("🏁 All integration hooks cleared. Jest can now safely exit.");
}
