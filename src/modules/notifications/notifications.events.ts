import { eventBus } from "../../shared/event-bus";
import { notificationsService } from "./notifications.service";
import { logger } from "../../shared/logger";

/**
 * Initializes all integration event subscriptions for the Notifications module
 */
export function initNotificationsEvents(): void {
  // 1. Listen for new user registrations to send welcome letters
  eventBus.subscribe("user.registered", async (event) => {
    const { userId, email, name } = event.payload;
    logger.info(
      "notifications-events",
      "Received user.registered event. Dispatching welcome email...",
      { userId },
    );

    try {
      const title = "Welcome to Marketplace!";
      const body = `Hello ${name}, thank you for registering on our platform!`;
      await notificationsService.sendEmail(userId, email, title, body);
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch welcome email upon user registration",
        { userId, error: error.message },
      );
      throw error;
    }
  });

  // 2. Listen for order placement to notify customers about invoice generation
  eventBus.subscribe("order.created", async (event) => {
    const { orderId, userId } = event.payload;
    logger.info(
      "notifications-events",
      "Received order.created event. Dispatching order confirmation notice...",
      { orderId },
    );

    try {
      const title = "Order Formed Successfully";
      const body = `Your order with ID: ${orderId} has been successfully generated. Please check your invoices to proceed with payment.`;
      const mockEmail = `user_${userId.substring(0, 8)}@marketplace.local`;

      await notificationsService.sendEmail(
        userId,
        mockEmail,
        title,
        body,
        orderId,
      );
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch order cancellation email notice",
        { orderId, error: error.message },
      );
      throw error;
    }
  });

  // 3. Listen for invoice settlement to notify both the customer and target vendors
  eventBus.subscribe("billing.invoice_paid", async (event) => {
    const { orderId, userId, amount, invoiceId } = event.payload;
    logger.info(
      "notifications-events",
      "Received billing.invoice_paid event. Dispatched payment confirmations...",
      { invoiceId },
    );

    try {
      const customerTitle = "Payment Confirmed";
      const customerBody = `We received your payment of ${(amount / 100).toFixed(2)} USD for order ${orderId}. Thank you for your purchase!`;
      const mockCustomerEmail = `user_${userId.substring(0, 8)}@marketplace.local`;
      await notificationsService.sendEmail(
        userId,
        mockCustomerEmail,
        customerTitle,
        customerBody,
        orderId,
      );

      logger.info(
        "notifications-events",
        "Payment receipts successfully dispatched to consumer vectors",
        { orderId },
      );
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to process notifications loop upon invoice settlement",
        { invoiceId, error: error.message },
      );
      throw error;
    }
  });

  // 4. Listen for order cancellations to notify customers
  eventBus.subscribe("order.cancelled", async (event) => {
    const { orderId, userId } = event.payload;
    logger.info(
      "notifications-events",
      "Received order.cancelled event. Dispatching cancellation summary...",
      { orderId },
    );

    try {
      const title = "Order Cancelled";
      const body = `Your order with ID: ${orderId} has been cancelled successfully. Any held funds have been automatically released.`;
      const mockEmail = `user_${userId.substring(0, 8)}@marketplace.local`;

      await notificationsService.sendEmail(
        userId,
        mockEmail,
        title,
        body,
        orderId,
      );
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch order cancellation email notice",
        { orderId, error: error.message },
      );
      throw error;
    }
  });

  // 5. Listen for password reset requests to deliver secure transactional recovery codes
  eventBus.subscribe("user.password_reset_requested", async (event) => {
    const { userId, email, token } = event.payload;
    logger.info(
      "notifications-events",
      "Received user.password_reset_requested event. Delivering recovery token...",
      { userId },
    );

    try {
      const resetUrl = `${process.env.FRONTEND_URL}/reset-password?token=${token}`;
      const title = "Password Reset Request";
      const body = `You requested a password reset. Please copy your recovery token to complete the action: ${resetUrl}\nThis link expires in 1 hour.`;

      await notificationsService.sendEmail(userId, email, title, body);
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to send password reset email layout carrier",
        { userId, error: error.message },
      );
      throw error;
    }
  });

  logger.info(
    "notifications-events",
    "Notification module integration event subscribers successfully registered",
  );
}
