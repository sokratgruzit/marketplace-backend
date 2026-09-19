import { db } from "../../config/database";
import { sagaProcesses } from "./saga.schema";
import { orderSagaQueue } from "./saga.queue";
import { SagaStatus, OrderSagaStep, OrderSagaPayload } from "./saga.types";
import { logger } from "../../shared/logger";

export class SagaService {
  /**
   * Запускает новый сквозной процесс оркестрации для созданного заказа
   */
  async startOrderSaga(orderPayload: OrderSagaPayload): Promise<void> {
    const { orderId, userId, totalPrice } = orderPayload;

    try {
      // 1. НАДЕЖНОСТЬ: Сохраняем стартовый шаг процесса в PostgreSQL на диск
      const [insertedProcess] = await db
        .insert(sagaProcesses)
        .values({
          orderId,
          status: SagaStatus.PENDING,
          currentStep: OrderSagaStep.RESERVE_STOCK, // Стартуем со склада
          payload: orderPayload, // Drizzle сам сериализует объект в jsonb
        })
        .returning();

      logger.info(
        "saga-service",
        "Saga process record committed to PostgreSQL",
        {
          sagaId: insertedProcess.id,
          orderId,
        },
      );

      // 2. СКОРОСТЬ: Пушим задачу в Redis через BullMQ для мгновенного пинка воркеру
      // Идентификатором задачи в Redis (jobId) делаем UUID строки из базы данных
      await orderSagaQueue.add(`order-checkout-${orderId}`, orderPayload, {
        jobId: insertedProcess.id,
      });

      logger.info(
        "saga-service",
        "Saga fast-track execution trigger sent to Redis",
        {
          sagaId: insertedProcess.id,
          orderId,
        },
      );
    } catch (error: any) {
      logger.error(
        "saga-service",
        "Critical failure during saga initialization pipeline",
        {
          orderId,
          error: error.message,
        },
      );
      throw error;
    }
  }
}

export const sagaService = new SagaService();
