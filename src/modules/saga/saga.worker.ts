import { Worker, Job } from "bullmq";
import { eq } from "drizzle-orm";
import { db } from "../../config/database";
import { redisConnection } from "../../config/redis";
import { ORDER_SAGA_QUEUE_NAME } from "./saga.queue";
import { sagaProcesses } from "./saga.schema";
import { SagaStatus, OrderSagaStep, OrderSagaPayload } from "./saga.types";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";
import { inventories } from "../inventory/inventory.schema";
import { generatePochtaRuUrl } from "../../shared/adapters/shipping/pochta.adapter";

// Внутренняя ссылка на реальный экземпляр воркера BullMQ
let instance: Worker<OrderSagaPayload> | null = null;

/**
 * Внутренняя функция фабрики для инициализации воркера строго по требованию (Lazy)
 */
function getWorkerInstance(): Worker<OrderSagaPayload> {
  if (!instance) {
    instance = new Worker<OrderSagaPayload>(
      ORDER_SAGA_QUEUE_NAME,
      async (job: Job<OrderSagaPayload>) => {
        const sagaId = job.id!; // UUID строки процесса из PostgreSQL
        const payload = job.data;
        const { orderId } = payload;

        logger.info(
          "saga-worker",
          "Acquired saga task execution lease from Redis",
          { sagaId, orderId },
        );

        try {
          // 0. ВЫЧИТКА СВЕЖЕГО СТАТУСА
          const [currentSagaRecord] = await db
            .select()
            .from(sagaProcesses)
            .where(eq(sagaProcesses.id, sagaId))
            .limit(1);

          if (!currentSagaRecord) {
            throw new Error(
              `Saga process record with ID ${sagaId} not found in database`,
            );
          }

          if (
            currentSagaRecord.status === SagaStatus.COMPLETED ||
            currentSagaRecord.status === SagaStatus.FAILED
          ) {
            logger.info(
              "saga-worker",
              "Saga process is already finalized. Terminating task execution",
              { sagaId, status: currentSagaRecord.status },
            );
            return;
          }

          // =======================================================================
          // ВЕТВЛЕНИЕ: ШАГ 3 (PAYMENT_PENDING) -> ФИНАЛИЗАЦИЯ ПОСЛЕ ОПЛАТЫ ИНВОЙСА
          // =======================================================================
          if (currentSagaRecord.currentStep === OrderSagaStep.PAYMENT_PENDING) {
            logger.info(
              "saga-worker",
              "Executing Step 3: Finalizing order upon successful invoice settlement...",
              { orderId },
            );

            try {
              // 1. Команда складу списать заблокированный товар намертво
              for (const item of payload.items) {
                await eventBus.publish(
                  "saga",
                  "inventory.confirm_reservation_command",
                  { productId: item.productId, quantity: item.quantity },
                );
              }

              // 2. Команда биллингу распределить заблокированный кэш на балансы вендоров
              const splits = payload.items.map((item) => {
                const rate =
                  (item as any).commissionRate !== undefined
                    ? (item as any).commissionRate
                    : 1500;
                const itemTotal = item.price * item.quantity;
                const platformCommission = Math.floor(
                  (itemTotal * rate) / 10000,
                );
                const vendorShare = itemTotal - platformCommission;

                return { vendorId: item.vendorId, amount: vendorShare };
              });

              for (const split of splits) {
                if (split.vendorId && split.amount > 0) {
                  await eventBus.publish(
                    "saga",
                    "billing.hold_vendor_funds_command",
                    { vendorId: split.vendorId, amount: split.amount },
                  );
                }
              }

              // 3. Команда модулю заказов перевести статус в 'paid'
              await eventBus.publish("saga", "orders.update_status_command", {
                orderId,
                status: "paid",
              });

              // 4. Закрываем Сагу в БД со статусом COMPLETED
              await db
                .update(sagaProcesses)
                .set({
                  status: SagaStatus.COMPLETED,
                  currentStep: OrderSagaStep.CONFIRMED,
                  updatedAt: new Date(),
                })
                .where(eq(sagaProcesses.id, sagaId));

              logger.info(
                "saga-worker",
                "Step 3 completed successfully. Saga pipeline closed with COMPLETED status",
                { orderId, sagaId },
              );
              return;
            } catch (paymentFinalizeError: any) {
              logger.error(
                "saga-worker",
                "Step 3 Failed: Fatal error during escrow allocation",
                { orderId, error: paymentFinalizeError.message },
              );

              await db
                .update(sagaProcesses)
                .set({
                  status: SagaStatus.FAILED,
                  currentStep: OrderSagaStep.FAILED,
                  errorLog: `Payment commit failed: ${paymentFinalizeError.message}`,
                  updatedAt: new Date(),
                })
                .where(eq(sagaProcesses.id, sagaId));

              throw paymentFinalizeError;
            }
          }
          // =======================================================================
          // ВЕТВЛЕНИЕ: СТАРТ САГИ (ВЫПОЛНЯЕТСЯ ПРИ СОЗДАНИИ ЗАКАЗА)
          // =======================================================================
          await db
            .update(sagaProcesses)
            .set({ status: SagaStatus.PROCESSING, updatedAt: new Date() })
            .where(eq(sagaProcesses.id, sagaId));

          // ШАГ 1: БРОНИРОВАНИЕ ТОВАРА НА СКЛАДЕ
          logger.info(
            "saga-worker",
            "Executing Step 1: Reserving stock pools...",
            {
              orderId,
            },
          );

          try {
            const stockUpdates = await db.transaction(async (tx) => {
              const updates: Array<{
                productId: string;
                availableStock: number;
              }> = [];

              for (const item of payload.items) {
                const [stockRecord] = await tx
                  .select()
                  .from(inventories)
                  .where(eq(inventories.productId, item.productId))
                  .for("update")
                  .limit(1);

                if (!stockRecord) {
                  throw new Error(
                    `Inventory record not found for product ID: ${item.productId}`,
                  );
                }

                const availableStock = stockRecord.stock - stockRecord.reserved;
                if (availableStock < item.quantity) {
                  throw new Error(
                    `Insufficient stock available for product ID: ${item.productId}. Requested: ${item.quantity}, Available: ${availableStock}`,
                  );
                }

                const newReserved = stockRecord.reserved + item.quantity;

                await tx
                  .update(inventories)
                  .set({
                    reserved: newReserved,
                    updatedAt: new Date(),
                  })
                  .where(eq(inventories.productId, item.productId));

                updates.push({
                  productId: item.productId,
                  availableStock: Math.max(0, stockRecord.stock - newReserved),
                });
              }

              return updates;
            });

            // Синхронизируем проекцию availableStock в catalog.products через EventBus
            for (const update of stockUpdates) {
              await eventBus.publish("inventory", "inventory.stock_updated", {
                productId: update.productId,
                availableStock: update.availableStock,
              });
            }

            await db
              .update(sagaProcesses)
              .set({
                currentStep: OrderSagaStep.ISSUE_INVOICE,
                updatedAt: new Date(),
              })
              .where(eq(sagaProcesses.id, sagaId));
          } catch (stockError: any) {
            logger.warn(
              "saga-worker",
              "Step 1 Failed: Insufficient stock. Triggering rollback...",
              { orderId },
            );

            await db
              .update(sagaProcesses)
              .set({
                status: SagaStatus.FAILED,
                currentStep: OrderSagaStep.CANCELLED,
                errorLog: stockError.message,
                updatedAt: new Date(),
              })
              .where(eq(sagaProcesses.id, sagaId));

            await eventBus.publish("saga", "orders.cancel_order_command", {
              orderId,
              reason: "system_compensation",
            });
            return;
          }

          logger.info(
            "saga-worker",
            "Step 1 completed successfully. Moving forward...",
            { orderId },
          );

          // ШАГ 2: АВТОМАТИЧЕСКОЕ ВЫСТАВЛЕНИЕ ИНВОЙСА + РАСЧЕТ ДОСТАВКИ ПОЧТЫ
          logger.info(
            "saga-worker",
            "Executing Step 2: Issuing customer invoice with isolated splits & shipping calculation...",
            { orderId },
          );

          try {
            let shippingCost = 0;

            try {
              const pochtaRuUrl = generatePochtaRuUrl({
                items: payload.items,
                pickupAddress: payload.pickupAddress,
                shippingAddress: payload.shippingAddress,
                totalPrice: payload.totalPrice,
              });

              const response = await fetch(pochtaRuUrl);
              if (!response.ok) {
                throw new Error(
                  `Russian Post API responded with status code ${response.status}`,
                );
              }

              const pochtaData = await response.json();

              if (!pochtaData.paynds) {
                throw new Error(
                  "Invalid response format received from Russian Post API (missing paynds metric)",
                );
              }

              shippingCost = Number(pochtaData.paynds);

              logger.info(
                "saga-worker",
                "Successfully resolved dynamic shipping tariff from Russian Post",
                { orderId, shippingCostInCents: shippingCost },
              );
            } catch (shippingError: any) {
              logger.error(
                "saga-worker",
                "Shipping calculation failed, falling back to 0 or throwing",
                { orderId, error: shippingError.message },
              );
              throw shippingError;
            }

            const splits = payload.items.map((item) => {
              const rate =
                (item as any).commissionRate !== undefined
                  ? (item as any).commissionRate
                  : 1500;
              const itemTotal = item.price * item.quantity;
              const platformCommission = Math.floor((itemTotal * rate) / 10000);
              const vendorShare = itemTotal - platformCommission;
              return { vendorId: item.vendorId, amount: vendorShare };
            });

            const finalInvoiceAmount = payload.totalPrice + shippingCost;

            await eventBus.publish("saga", "billing.create_invoice_command", {
              orderId,
              userId: payload.userId,
              amount: finalInvoiceAmount,
              shippingCost,
              splits,
            });

            await db
              .update(sagaProcesses)
              .set({
                currentStep: OrderSagaStep.PAYMENT_PENDING,
                payload: { ...payload, shippingCost, finalInvoiceAmount },
                updatedAt: new Date(),
              })
              .where(eq(sagaProcesses.id, sagaId));

            logger.info(
              "saga-worker",
              "Step 2 completed. 15% marketplace commission applied to vendor splits successfully",
              { orderId, finalInvoiceAmount },
            );
          } catch (billingError: any) {
            logger.error(
              "saga-worker",
              "Step 2 Failed: Billing generation crashed. Rolling back stock...",
              { orderId },
            );

            await db
              .update(sagaProcesses)
              .set({
                status: SagaStatus.FAILED,
                currentStep: OrderSagaStep.CANCELLED,
                errorLog: billingError.message,
                updatedAt: new Date(),
              })
              .where(eq(sagaProcesses.id, sagaId));

            for (const item of payload.items) {
              await eventBus.publish(
                "saga",
                "inventory.release_reservation_command",
                { productId: item.productId, quantity: item.quantity },
              );
            }

            await eventBus.publish("saga", "orders.cancel_order_command", {
              orderId,
              reason: "system_compensation",
            });
            return;
          }
        } catch (criticalError: any) {
          logger.error(
            "saga-worker",
            "Fatal exception caught inside saga processing loop",
            { sagaId, error: criticalError.message },
          );

          await db
            .update(sagaProcesses)
            .set({
              status: SagaStatus.FAILED,
              errorLog: criticalError.message,
              updatedAt: new Date(),
            })
            .where(eq(sagaProcesses.id, sagaId));

          throw criticalError;
        }
      },
      { connection: redisConnection, concurrency: 1 },
    );

    logger.info(
      "saga-worker",
      `BullMQ Order Saga background worker successfully registered and polling Redis`,
    );
  }
  return instance;
}

/**
 * УМНЫЙ ПРОКСИ-ОБЪЕКТ: Прозрачно перенаправляет вызовы на ленивый инстанс воркера.
 */
export const orderSagaWorker = new Proxy({} as Worker<OrderSagaPayload>, {
  get: (target, prop) => {
    const realWorker = getWorkerInstance();
    const value = Reflect.get(realWorker, prop);
    if (typeof value === "function") {
      return value.bind(realWorker);
    }
    return value;
  },
});

/**
 * НАШЕ УЛУЧШЕНИЕ: Изолированный метод для безопасного закрытия воркера в тестах
 */
export async function closeOrderSagaWorker(): Promise<void> {
  if (instance) {
    logger.info(
      "saga-worker",
      `Gracefully stopping BullMQ Order Saga background worker...`,
    );
    await instance.close();
    instance = null;
    logger.info(
      "saga-worker",
      `BullMQ Order Saga background worker successfully stopped.`,
    );
  }
}
getWorkerInstance();
