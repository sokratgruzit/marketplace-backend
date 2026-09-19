import { eventBus } from "../../shared/event-bus";
import { billingService } from "./billing.service";
import { logger } from "../../shared/logger";
import { db } from "../../config/database";
import { vendorInvoiceSplits, invoices } from "./billing.schema";
import { eq, sql } from "drizzle-orm";

/**
 * Initializes all integration event subscriptions for the Billing module
 */
export function initBillingEvents(): void {
  // 1. Listen for new order creation to automatically generate customer invoices and isolated vendor splits
  // eventBus.subscribe("order.created", async (event) => {
  //   const { orderId, userId, totalPrice, items } = event.payload;
  //   logger.info(
  //     "billing-events",
  //     "Received order.created event. Generating customer invoice with isolated splits...",
  //     { orderId, userId },
  //   );

  //   try {
  //     // Мапим сплиты вендоров напрямую из обогащенного payload события order.created
  //     const splits = Array.isArray(items)
  //       ? items.map((item: any) => ({
  //           vendorId: item.vendorId,
  //           amount: item.price * item.quantity,
  //         }))
  //       : [];

  //     // Передаем сплиты в обновленный метод сервиса для атомарного сохранения
  //     await billingService.createInvoice(orderId, userId, totalPrice, splits);
  //   } catch (error: any) {
  //     logger.error(
  //       "billing-events",
  //       "Failed to automatically issue invoice on order creation",
  //       { orderId, error: error.message },
  //     );
  //     throw error;
  //   }
  // });

  // 2. Listen for order cancellations to clear or roll back escrow held balances if applicable
  // eventBus.subscribe("order.cancelled", async (event) => {
  //   const { orderId, items } = event.payload;
  //   logger.info(
  //     "billing-events",
  //     "Received order.cancelled event. Cancelling associated invoice and reversing escrow holds...",
  //     { orderId },
  //   );

  //   try {
  //     // 1. Сначала находим сам инвойс по orderId внутри биллинга
  //     const [invoiceRecord] = await db
  //       .select()
  //       .from(invoices)
  //       .where(eq(invoices.orderId, orderId))
  //       .limit(1);

  //     // 2. Если инвойс нашли, отменяем его по его родному id через сервис
  //     if (invoiceRecord) {
  //       await billingService.cancelInvoiceByOrderId(invoiceRecord.id);
  //     }

  //     // Loop through order structure vectors to check if vendor escrow hooks require clearing
  //     if (items && Array.isArray(items)) {
  //       for (const item of items) {
  //         if (item.vendorId && item.price && item.quantity) {
  //           const amountToReverse = item.price * item.quantity;
  //           await billingService.reverseVendorFunds(
  //             item.vendorId,
  //             amountToReverse,
  //           );
  //         }
  //       }
  //     }
  //   } catch (error: any) {
  //     logger.error(
  //       "billing-events",
  //       "Failed to cleanly reverse vendor escrow funds and cancel invoice upon order cancellation",
  //       { orderId, error: error.message },
  //     );
  //     throw error;
  //   }
  // });

  // 3. Listen for successful invoice settlement to allocate earnings inside escrow holding
  eventBus.subscribe("billing.invoice_paid", async (event) => {
    const { orderId, invoiceId } = event.payload;
    logger.info(
      "billing-events",
      "Received billing.invoice_paid event. Allocating earnings to vendor balances...",
      { invoiceId, orderId },
    );

    try {
      // ИСПРАВЛЕНИЕ: Добавляем явное приведение строки из payload к типу ::uuid через sql``
      const splits = await db
        .select()
        .from(vendorInvoiceSplits)
        .where(sql`${vendorInvoiceSplits.invoiceId} = ${invoiceId}::uuid`);

      // === ДОБАВЛЯЕМ ЛОГИ ДЛЯ ПРОВЕРКИ ===
      console.log("=== ТЕСТ БИЛЛИНГА ===");
      console.log("Ищем сплиты для invoiceId:", invoiceId);
      console.log(
        "Что реально нашла база (массив splits):",
        JSON.stringify(splits, null, 2),
      );
      console.log("=====================");

      for (const split of splits) {
        if (split.vendorId && split.amount > 0) {
          // Начисляем замороженный баланс вендору из изолированных локальных данных
          await billingService.holdVendorFunds(split.vendorId, split.amount);
        }
      }
    } catch (error: any) {
      logger.error(
        "billing-events",
        "Failed to distribute vendor escrow earnings upon invoice settlement",
        { invoiceId, orderId, error: error.message },
      );
      throw error;
    }
  });

  logger.info(
    "billing-events",
    "Billing module integration event subscribers successfully registered",
  );
}
