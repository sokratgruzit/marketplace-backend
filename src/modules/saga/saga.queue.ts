import { Queue } from "bullmq";
import { redisConnection } from "../../config/redis";
import { OrderSagaPayload } from "./saga.types";
import { logger } from "../../shared/logger";

export const ORDER_SAGA_QUEUE_NAME = "order-saga-queue";

// Внутренняя ссылка на реальный экземпляр очереди BullMQ
let instance: Queue<OrderSagaPayload> | null = null;

/**
 * Внутренняя функция фабрики для инициализации очереди строго по требованию (Lazy)
 */
function getQueueInstance(): Queue<OrderSagaPayload> {
  if (!instance) {
    instance = new Queue<OrderSagaPayload>(ORDER_SAGA_QUEUE_NAME, {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: "exponential",
          delay: 2000,
        },
        removeOnComplete: true,
        removeOnFail: false,
      },
    });

    logger.info(
      "saga-queue",
      `BullMQ Order Saga Queue [${ORDER_SAGA_QUEUE_NAME}] successfully lazy-initialized`,
    );
  }
  return instance;
}

/**
 * УМНЫЙ ПРОКСИ-ОБЪЕКТ: Перехватывает любые обращения к методам очереди (add, close и т.д.)
 * и прозрачно перенаправляет их на ленивый экземпляр.
 * Полностью сохраняет 100% совместимость со всей старой кодовой базой!
 */
export const orderSagaQueue = new Proxy({} as Queue<OrderSagaPayload>, {
  get: (target, prop) => {
    const realQueue = getQueueInstance();
    const value = Reflect.get(realQueue, prop);
    if (typeof value === "function") {
      return value.bind(realQueue);
    }
    return value;
  },
});

/**
 * НАШЕ УЛУЧШЕНИЕ: Изолированный метод для безопасного закрытия очереди в тестах
 */
export async function closeOrderSagaQueue(): Promise<void> {
  if (instance) {
    logger.info(
      "saga-queue",
      `Gracefully closing BullMQ Order Saga Queue [${ORDER_SAGA_QUEUE_NAME}]...`,
    );
    await instance.close();
    instance = null;
    logger.info("saga-queue", `BullMQ Order Saga Queue successfully stopped.`);
  }
}
