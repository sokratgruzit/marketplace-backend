import { Queue } from "bullmq";
import { redisConnection } from "../../config/redis";
import { OrderSagaPayload } from "./saga.types";
import { logger } from "../../shared/logger";

// Имя нашей изолированной очереди в Redis
export const ORDER_SAGA_QUEUE_NAME = "order-saga-queue";

/**
 * Инициализируем очередь BullMQ для управления процессами Чекаута.
 * Передаем наше готовое подключение redisConnection.
 */
export const orderSagaQueue = new Queue<OrderSagaPayload>(
  ORDER_SAGA_QUEUE_NAME,
  {
    connection: redisConnection,
    defaultJobOptions: {
      attempts: 3, // Если воркер упадет из-за сети, BullMQ автоматически повторит шаг 3 раза
      backoff: {
        type: "exponential",
        delay: 2000, // Задержка между попытками: 2с, 4с, 8с...
      },
      removeOnComplete: true, // Удаляем успешно выполненные задачи из Redis, чтобы не забивать память
      removeOnFail: false, // Сохраняем упавшие задачи в Redis для аудита и ручного разбора
    },
  },
);

logger.info(
  "saga-queue",
  `BullMQ Order Saga Queue [${ORDER_SAGA_QUEUE_NAME}] successfully initialized`,
);
