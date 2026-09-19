import { eventBus } from "../../shared/event-bus";
import { cartService } from "./cart.service";
import { logger } from "../../shared/logger";

/**
 * Initializes all event subscriptions for the Cart module
 */
export function initCartEvents(): void {
  // Listen to the 'order.created' event emitted by the Orders module
  eventBus.subscribe("order.created", async (event) => {
    const { userId, orderId } = event.payload;

    logger.info(
      "cart-events",
      `Received order.created event. Clearing cart...`,
      { orderId, userId },
    );

    try {
      // Trigger the service method to clear the database table for this user
      await cartService.clearCart(userId);
    } catch (error: any) {
      logger.error(
        "cart-events",
        `Failed to execute cart clearing on order.created event`,
        {
          eventId: event.id,
          orderId,
          userId,
          error: error.message,
        },
      );
      // Throwing error allows EventBus to catch it and trigger a retry via Outbox Worker later
      throw error;
    }
  });

  logger.info(
    "cart-events",
    "Cart module event listeners successfully registered",
  );
}
