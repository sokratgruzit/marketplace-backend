import { eventBus } from "../../shared/event-bus";
import { inventoryService } from "./inventory.service";
import { logger } from "../../shared/logger";

/**
 * Initializes all integration event subscriptions for the Inventory module
 */
export function initInventoryEvents(): void {
  // 1. Listen for new product creation to initialize stock allocation records
  eventBus.subscribe("catalog.product_created", async (event) => {
    const { productId } = event.payload;
    logger.info(
      "inventory-events",
      "Received catalog.product_created event. Initializing stock record...",
      { productId },
    );

    try {
      await inventoryService.initializeProductStock(productId);
    } catch (error: any) {
      logger.error(
        "inventory-events",
        "Failed to auto-initialize product stock allocation",
        { productId, error: error.message },
      );
      throw error;
    }
  });

  // 2. Listen for order placement to lock down item availability pools
  // eventBus.subscribe("order.created", async (event) => {
  //   const { items, orderId } = event.payload;
  //   logger.info(
  //     "inventory-events",
  //     "Received order.created event. Reserving items...",
  //     { orderId },
  //   );

  //   try {
  //     // Loop through all purchased items inside the event payload package
  //     for (const item of items) {
  //       await inventoryService.reserveStock(item.productId, item.quantity);
  //     }
  //   } catch (error: any) {
  //     logger.error(
  //       "inventory-events",
  //       "Stock reservation block failed upon order placement. Emitting compensation event...",
  //       { orderId, error: error.message },
  //     );

  //     // ИСПРАВЛЕНИЕ: Публикуем событие провала, чтобы модуль заказов сделал отмену заказа
  //     await eventBus.publish("inventory", "inventory.reservation_failed", {
  //       orderId,
  //       reason: error.message,
  //     });

  //     throw error;
  //   }
  // });

  // 3. Listen for order cancellations to return items back to active stock pools
  // eventBus.subscribe("order.cancelled", async (event) => {
  //   const { items, orderId } = event.payload;
  //   logger.info(
  //     "inventory-events",
  //     "Received order.cancelled event. Releasing item holds...",
  //     { orderId },
  //   );

  //   try {
  //     for (const item of items) {
  //       await inventoryService.releaseReservation(
  //         item.productId,
  //         item.quantity,
  //       );
  //     }
  //   } catch (error: any) {
  //     logger.error(
  //       "inventory-events",
  //       "Failed to completely release stock reservation holds on cancel",
  //       { orderId, error: error.message },
  //     );
  //     throw error;
  //   }
  // });

  logger.info(
    "inventory-events",
    "Inventory module integration event subscribers successfully registered",
  );
}
