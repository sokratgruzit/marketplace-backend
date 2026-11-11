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
import { catalogService } from "../modules/catalog/catalog.service";
import { orders } from "../modules/orders/orders.schema";
import { eq } from "drizzle-orm";
import { db } from "../config/database";
import { logger } from "./logger";

/**
 * Регистрирует все сквозные подписки для модулей, Саги и Арбитража через существующий Redis EventBus.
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
        await db
          .update(sagaProcesses)
          .set({
            currentStep: OrderSagaStep.PAYMENT_PENDING,
            updatedAt: new Date(),
          })
          .where(eq(sagaProcesses.id, associatedSaga.id));

        await orderSagaQueue.add(
          `order-payment-confirmation-${orderId}`,
          associatedSaga.payload as OrderSagaPayload,
          { jobId: associatedSaga.id },
        );
      }
    },
  );

  // ===========================================================================
  // 2. ОБРАБОТЧИКИ СИСТЕМНЫХ КОМАНД СAГИ И АРБИТРАЖА (Слушают приказы)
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

  // Склад слушает команду на окончательное списание брони после оплаты заказа
  eventBus.subscribe(
    "inventory.confirm_reservation_command",
    async (event: IntegrationEvent) => {
      const { productId, quantity } = event.payload;
      logger.info(
        "inventory-handlers",
        "Executing inventory.confirm_reservation_command from Redis task stream",
        { productId, quantity },
      );
      await inventoryService.confirmReservation(productId, quantity);
    },
  );

  // Биллинг слушает команду на автоматическое выставление счета
  eventBus.subscribe(
    "billing.create_invoice_command",
    async (event: IntegrationEvent) => {
      const { orderId, userId, amount, shippingCost, splits } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.create_invoice_command from Redis task stream",
        { orderId, amount },
      );

      const createdInvoice = await billingService.createInvoice(
        orderId,
        userId,
        amount,
        splits,
      );

      if (createdInvoice) {
        await eventBus.publish("billing", "billing.invoice_created", {
          orderId,
          invoiceId: createdInvoice.id,
          shippingCost: shippingCost ?? 0,
          finalAmount: createdInvoice.amount,
        });
      }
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

  // Заказы слушают команду на смену статуса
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

  // ЗАКАЗЫ: Синхронизируем выставленный счет и стоимость доставки в локальную проекцию заказа
  eventBus.subscribe(
    "billing.invoice_created",
    async (event: IntegrationEvent) => {
      const { orderId, invoiceId, shippingCost, finalAmount } = event.payload;
      logger.info(
        "orders-handlers",
        "Intercepted billing.invoice_created event from Redis. Updating order financial summary...",
        { orderId, invoiceId, shippingCost, finalAmount },
      );

      await db
        .update(orders)
        .set({
          invoiceId,
          shippingCost,
          finalAmount,
          updatedAt: new Date(),
        })
        .where(eq(orders.id, orderId));
    },
  );

  // АРБИТРАЖ: Биллинг слушает команду на полный возврат эскроу покупателю при проигрыше спора вендором
  eventBus.subscribe(
    "billing.refund_escrow_command",
    async (event: IntegrationEvent) => {
      const { orderId, vendorId } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.refund_escrow_command from Redis task stream due to dispute resolution",
        { orderId, vendorId },
      );

      const [invoiceRecord] = await db
        .select()
        .from(invoices)
        .where(eq(invoices.orderId, orderId))
        .limit(1);

      if (invoiceRecord) {
        await billingService.cancelInvoiceByOrderId(invoiceRecord.id);

        const splitsRecords = await db
          .select()
          .from(vendorInvoiceSplits)
          .where(eq(vendorInvoiceSplits.invoiceId, invoiceRecord.id));

        for (const split of splitsRecords) {
          await billingService.reverseVendorFunds(split.vendorId, split.amount);
        }
      }
    },
  );

  // АРБИТРАЖ: Биллинг слушает команду принудительного закрытия клиринга в пользу вендора
  eventBus.subscribe(
    "billing.force_platform_settlement_command",
    async (event: IntegrationEvent) => {
      const { orderId, vendorId } = event.payload;
      logger.info(
        "billing-handlers",
        "Executing billing.force_platform_settlement_command due to dispute victory by vendor",
        { orderId, vendorId },
      );

      const fakeEvent: IntegrationEvent = {
        id: crypto.randomUUID(),
        module: "disputes_override",
        eventName: "order.status_updated",
        timestamp: new Date().toISOString(),
        payload: { orderId, status: "delivered", forceDisputeRelease: true },
      };

      const registeredHandlers = (global as any).__deliveredHandler;
      if (registeredHandlers) {
        await registeredHandlers(fakeEvent);
      }
    },
  );
  // ===========================================================================
  // 3. ДОМЕННЫЕ ПОДПИСЧИКИ МЕЖМОДУЛЬНОЙ СИНХРОНИЗАЦИИ
  // ===========================================================================

  // АРБИТРАЖ: Заказы слушают открытие спора, чтобы мгновенно заморозить свой стейт
  eventBus.subscribe("dispute.opened", async (event: IntegrationEvent) => {
    const { orderId, disputeId } = event.payload;
    logger.info(
      "orders-handlers",
      "Intercepted dispute.opened event from Redis. Freezing order state...",
      { orderId, disputeId },
    );

    // Принудительно выставляем статус 'disputed' заголовку заказа через команду
    await ordersService.updateStatus(orderId, "disputed");
  });

  // Биллинг перехватывает обновление статуса заказа для автоматического релиза холдов
  const deliveredHandler = async (event: IntegrationEvent) => {
    const { orderId, status, forceDisputeRelease } = event.payload;

    if (status !== "delivered") return;

    logger.info(
      "billing-handlers",
      "Intercepted order.status_updated with 'delivered' status. Checking escrow locks...",
      { orderId },
    );

    // ПРЕДОХРАНИТЕЛЬ АРБИТРАЖА: Запрашиваем актуальный стейт через сервис заказов
    const liveOrder = await ordersService.getOrderById(
      orderId,
      "system_compensation",
    );

    // Если заказ заблокирован под активным спором и это не принудительный байпас от админа — рубим клиринг
    if (liveOrder && liveOrder.status === "disputed" && !forceDisputeRelease) {
      logger.warn(
        "billing-handlers",
        "Escrow release sequence ABORTED: Target order is currently locked under active dispute arbitration",
        { orderId },
      );
      return;
    }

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

    // Читаем сохраненный контекст Саги для вытаскивания чистой стоимости Почты России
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

    // Вычисляем чистую комиссию 15%, удержанную маркетплейсом с товаров
    const totalItemsPrice = invoiceRecord.amount - shippingAmount;
    const commissionAmount = Math.max(0, totalItemsPrice - totalSplitsAmount);

    // Атомарно пополняем логистический баланс маркетплейса
    if (shippingAmount > 0) {
      logger.info(
        "billing-handlers",
        "Settling platform shipping revenues to logistics pool...",
        { orderId, shippingAmount },
      );
      await billingService.releasePlatformShippingFunds(shippingAmount);
    }

    // Атомарно пополняем комиссионный баланс чистой прибыли маркетплейса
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
  };

  // Сохраняем ссылку на обработчик глобально для обхода блокировок при победе вендора в арбитраже
  (global as any).__deliveredHandler = deliveredHandler;
  eventBus.subscribe("order.status_updated", deliveredHandler);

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

      await catalogService.updateCachedStock(productId, availableStock);
    },
  );

  logger.info(
    "event-handlers",
    "All global isolated event & command handlers successfully wired to Redis EventBus instance",
  );
}
