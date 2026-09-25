import { eventBus, IntegrationEvent } from "./event-bus";
import { sagaService } from "../modules/saga/saga.service";
import { orderSagaQueue } from "../modules/saga/saga.queue";
import { sagaProcesses } from "../modules/saga/saga.schema";
import { OrderSagaStep, OrderSagaPayload } from "../modules/saga/saga.types";
import { billingService } from "../modules/billing/billing.service";
import {
  invoices,
  vendorInvoiceSplits,
} from "../modules/billing/billing.schema";
import { ordersService } from "../modules/orders/orders.service";
import { inventoryService } from "../modules/inventory/inventory.service";
import { catalogService } from "../modules/catalog/catalog.service"; // ИМПОРТ СЕРВИСА КАТАЛОГА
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

  // ===========================================================================
  // 3. ДОМЕННЫЕ ПОДПИСЧИКИ МЕЖМОДУЛЬНОЙ СИНХРОНИЗАЦИИ
  // ===========================================================================

  // Биллинг перехватывает обновление статуса заказа для автоматического релиза холдов
  eventBus.subscribe(
    "order.status_updated",
    async (event: IntegrationEvent) => {
      const { orderId, status } = event.payload;

      if (status !== "delivered") return;

      logger.info(
        "billing-handlers",
        "Intercepted order.status_updated with 'delivered' status. Initiating escrow release...",
        { orderId },
      );

      const [invoiceRecord] = await db
        .select()
        .from(invoices)
        .where(eq(invoices.orderId, orderId))
        .limit(1);

      if (!invoiceRecord) {
        logger.warn(
          "billing-handlers",
          "Invoice context not found for delivered order token",
          { orderId },
        );
        return;
      }
      const splitsRecords = await db
        .select()
        .from(vendorInvoiceSplits)
        .where(eq(vendorInvoiceSplits.invoiceId, invoiceRecord.id));

      if (splitsRecords.length === 0) {
        logger.warn(
          "billing-handlers",
          "No financial vendor splits registered for invoice record",
          { invoiceId: invoiceRecord.id },
        );
        return;
      }

      // Высвобождаем замороженные средства для каждого вендора асинхронно
      let totalSplitsAmount = 0;
      for (const split of splitsRecords) {
        await billingService.releaseVendorFunds(split.vendorId, split.amount);
        totalSplitsAmount += split.amount;
      }

      // 1. Читаем сохраненный контекст Саги для вытаскивания чистой стоимости Почты
      const [sagaRecord] = await db
        .select()
        .from(sagaProcesses)
        .where(eq(sagaProcesses.orderId, orderId))
        .limit(1);

      let shippingAmount = 0;
      if (sagaRecord && sagaRecord.payload) {
        const sagaPayload = sagaRecord.payload as any;
        shippingAmount = Number(sagaPayload.shippingCost || 0);
      }

      // Если в Саге нет стоимости доставки, страхуем по старой дельте
      if (shippingAmount === 0) {
        shippingAmount = invoiceRecord.amount - totalSplitsAmount;
      }

      // 2. Вычисляем чиссию комиссию 15%, удержанную маркетплейсом с товаров
      const totalItemsPrice = invoiceRecord.amount - shippingAmount;
      const commissionAmount = Math.max(0, totalItemsPrice - totalSplitsAmount);

      // 3. Атомарно пополняем логистический баланс маркетплейса
      if (shippingAmount > 0) {
        logger.info(
          "billing-handlers",
          "Settling platform shipping revenues to logistics pool...",
          { orderId, shippingAmount },
        );
        await billingService.releasePlatformShippingFunds(shippingAmount);
      }

      // 4. Атомарно пополняем комиссионный баланс чистой прибыли маркетплейса
      if (commissionAmount > 0) {
        logger.info(
          "billing-handlers",
          "Settling platform 15% default marketplace commission revenues...",
          { orderId, commissionAmount },
        );
        await billingService.releasePlatformCommissionFunds(commissionAmount);
      }

      logger.info(
        "billing-handlers",
        "Escrow balance release sequence completed for all order vendors and platform logistics/commission pools",
        { orderId, shippingAmount, commissionAmount },
      );
    },
  );

  // СИНХРОНИЗАЦИЯ КАТАЛОГА: Слушаем обновление остатков на складе и обновляем кэш в products
  eventBus.subscribe(
    "inventory.stock_updated",
    async (event: IntegrationEvent) => {
      const { productId, availableStock } = event.payload;

      logger.info(
        "catalog-handlers",
        `Intercepted inventory.stock_updated event from transport mesh. Syncing visual availability...`,
        { productId, availableStock },
      );

      // Без локального try/catch — падение прокидывается наружу для Retry в BullMQ
      await catalogService.updateCachedStock(productId, availableStock);
    },
  );

  logger.info(
    "event-handlers",
    "All global isolated event & command handlers successfully wired to Redis EventBus instance",
  );
}
