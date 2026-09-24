import { eventBus, IntegrationEvent } from "./event-bus";
import { sagaService } from "../modules/saga/saga.service";
import { orderSagaQueue } from "../modules/saga/saga.queue";
import { sagaProcesses } from "../modules/saga/saga.schema";
import { OrderSagaStep, OrderSagaPayload } from "../modules/saga/saga.types";
import { billingService } from "../modules/billing/billing.service";
import { ordersService } from "../modules/orders/orders.service";
import { inventoryService } from "../modules/inventory/inventory.service"; // ДОБАВЛЕН ИМПОРТ
import { eq } from "drizzle-orm";
import { db } from "../config/database";
import { logger } from "./logger";

/**
 * Регистрирует все сквозные подписки для модулей и Саги через существующий Redis EventBus.
 * Полностью исключает циклическую зависимость на уровне кода сервисов!
 */
export function initGlobalEventHandlers(): void {
  // ===========================================================================
  // 1. ПОДПИСЧИКИ МОДУЛЯ САГИ (Слушает события системных изменений)
  // ===========================================================================

  // Сага ловит создание заказа из очереди Redis и запускает стейт-машину чекаута
  eventBus.subscribe("order.created", async (event: IntegrationEvent) => {
    const payload = event.payload as OrderSagaPayload;
    logger.info(
      "saga-handlers",
      "Intercepted order.created event from Redis. Initializing Orchestrator...",
      { orderId: payload.orderId },
    );
    await sagaService.startOrderSaga(payload);
  });

  // Сага ловит успешную оплату инвойса от Биллинга через шину Redis
  eventBus.subscribe(
    "billing.invoice_paid",
    async (event: IntegrationEvent) => {
      const { orderId } = event.payload as { orderId: string };
      logger.info(
        "saga-handlers",
        "Intercepted billing.invoice_paid event from Redis. Advancing Saga Step 3...",
        { orderId },
      );

      // Ищем запись саги для пинка воркера BullMQ
      const [associatedSaga] = await db
        .select()
        .from(sagaProcesses)
        .where(eq(sagaProcesses.orderId, orderId))
        .limit(1);

      if (associatedSaga) {
        // Обновляем шаг саги на PAYMENT_PENDING, чтобы воркер прошел по нужной ветке в Redis
        await db
          .update(sagaProcesses)
          .set({
            currentStep: OrderSagaStep.PAYMENT_PENDING,
            updatedAt: new Date(),
          })
          .where(eq(sagaProcesses.id, associatedSaga.id));

        // Пинаем воркер в Redis через приватную очередь BullMQ для финализации
        await orderSagaQueue.add(
          `order-payment-confirmation-${orderId}`,
          associatedSaga.payload as OrderSagaPayload,
          { jobId: associatedSaga.id },
        );
      }
    },
  );

  // ===========================================================================
  // 2. ОБРАБОТЧИКИ СИСТЕМНЫХ КОМАНД СAГИ (Слушают приказы от Orchestrator)
  // ===========================================================================

  // Склад слушает команду на аварийный откат и снятие брони (Компенсация Саги)
  eventBus.subscribe(
    "inventory.release_reservation_command",
    async (event: IntegrationEvent) => {
      const { productId, quantity } = event.payload;
      logger.info(
        "inventory-handlers",
        "Executing inventory.release_reservation_command from Redis task stream",
        { productId, quantity },
      );
      await inventoryService.releaseReservation(productId, quantity);
    },
  );

  // Биллинг слушает команду на автоматическое выставление счета
  eventBus.subscribe(
    "billing.create_invoice_command",
    async (event: IntegrationEvent) => {
      const { orderId, userId, amount, splits } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.create_invoice_command from Redis task stream",
        { orderId, amount },
      );
      await billingService.createInvoice(orderId, userId, amount, splits);
    },
  );

  // Биллинг слушает команду на аннулирование счета при отмене заказа
  eventBus.subscribe(
    "billing.cancel_invoice_command",
    async (event: IntegrationEvent) => {
      const { invoiceId } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.cancel_invoice_command from Redis task stream",
        { invoiceId },
      );
      await billingService.cancelInvoiceByOrderId(invoiceId);
    },
  );

  // Биллинг слушает команду на заморозку средств вендоров на балансах
  eventBus.subscribe(
    "billing.hold_vendor_funds_command",
    async (event: IntegrationEvent) => {
      const { vendorId, amount } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.hold_vendor_funds_command from Redis task stream",
        { vendorId, amount },
      );
      await billingService.holdVendorFunds(vendorId, amount);
    },
  );

  // Заказы слушают команду на смену статуса (например, на 'paid')
  eventBus.subscribe(
    "orders.update_status_command",
    async (event: IntegrationEvent) => {
      const { orderId, status } = event.payload;
      logger.info(
        "orders-handlers",
        "Executing orders.update_status_command from Redis task stream",
        { orderId, status },
      );
      await ordersService.updateStatus(orderId, status);
    },
  );

  // Заказы слушают команду на аварийную отмену (компенсация Саги)
  eventBus.subscribe(
    "orders.cancel_order_command",
    async (event: IntegrationEvent) => {
      const { orderId, reason } = event.payload;
      logger.info(
        "orders-handlers",
        "Executing orders.cancel_order_command due to failure context over Redis",
        { orderId, reason },
      );
      await ordersService.cancelOrder(orderId, "system_compensation");
    },
  );

  logger.info(
    "event-handlers",
    "All global isolated event & command handlers successfully wired to Redis EventBus instance",
  );
}
