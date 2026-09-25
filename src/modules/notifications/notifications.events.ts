import { eventBus } from "../../shared/event-bus";
import { notificationsService } from "./notifications.service";
import { logger } from "../../shared/logger"; // Твой AppLogger

/**
 * Initializes all integration event subscriptions for the Notifications module
 * Полностью реализует Omnichannel-маршрутизацию (Email + Browser Live Push)
 */
export function initNotificationsEvents(): void {
  // 1. Регистрация нового пользователя
  eventBus.subscribe("user.registered", async (event) => {
    const { userId, email, name } = event.payload;
    logger.info(
      "notifications-events",
      "Received user.registered event. Dispatching welcome omnichannel pack...",
      { userId },
    );

    try {
      const title = "Welcome to Marketplace!";
      const body = `Hello ${name}, thank you for registering on our platform!`;

      // Отправляем веерно в два канала параллельно
      await notificationsService.sendEmail(userId, email, title, body);
      await notificationsService.sendBrowserPush(userId, title, body);
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch welcome notifications upon user registration",
        { userId, error: error.message },
      );
      throw error;
    }
  });

  // 2. Создание заказа (Шаг 1 Саги)
  eventBus.subscribe("order.created", async (event) => {
    const { orderId, userId, totalPrice } = event.payload;
    logger.info(
      "notifications-events",
      "Received order.created event. Dispatching order confirmation notice...",
      { orderId },
    );

    try {
      const title = "Order Formed Successfully";
      const body = `Your order with ID: ${orderId} has been successfully generated. Amount: ${(totalPrice / 100).toFixed(2)} RUB. Please check your invoices to proceed with payment.`;
      const mockEmail = `user_${userId.substring(0, 8)}@marketplace.local`;

      await notificationsService.sendEmail(
        userId,
        mockEmail,
        title,
        body,
        orderId,
      );
      await notificationsService.sendBrowserPush(userId, title, body, orderId);
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch order confirmation notification package",
        { orderId, error: error.message },
      );
      throw error;
    }
  });

  // 3. Успешная оплата инвойса (Ветвление на Покупателя и каждого уникального Вендора)
  eventBus.subscribe("billing.invoice_paid", async (event) => {
    const { orderId, userId, amount, invoiceId, items } = event.payload;
    logger.info(
      "notifications-events",
      "Received billing.invoice_paid event. Dispatched payment confirmations to buyer and target vendors...",
      { invoiceId, orderId },
    );

    try {
      // А. Уведомляем Покупателя об успешной транзакции
      const customerTitle = "Payment Confirmed";
      const customerBody = `We received your payment of ${(amount / 100).toFixed(2)} RUB for order ${orderId}. Thank you for your purchase!`;
      const mockCustomerEmail = `user_${userId.substring(0, 8)}@marketplace.local`;

      await notificationsService.sendEmail(
        userId,
        mockCustomerEmail,
        customerTitle,
        customerBody,
        orderId,
      );
      await notificationsService.sendBrowserPush(
        userId,
        customerTitle,
        customerBody,
        orderId,
      );

      // Б. Уведомляем каждого уникального продавца, чей товар был в этом оплаченном заказе
      if (items && Array.isArray(items)) {
        const uniqueVendorIds = Array.from(
          new Set(items.map((item: any) => item.vendorId).filter(Boolean)),
        ) as string[];

        for (const vendorId of uniqueVendorIds) {
          const vendorTitle = "New Paid Order Received!";
          const vendorBody = `A customer has successfully paid for your product(s) inside order #${orderId}. Please collect and prepare the parcel for shipping.`;
          const mockVendorEmail = `vendor_${vendorId.substring(0, 8)}@marketplace.local`;

          await notificationsService.sendEmail(
            vendorId,
            mockVendorEmail,
            vendorTitle,
            vendorBody,
            orderId,
          );
          await notificationsService.sendBrowserPush(
            vendorId,
            vendorTitle,
            vendorBody,
            orderId,
          );
        }
      }

      logger.info(
        "notifications-events",
        "Payment receipts successfully dispatched to consumer and vendor vectors",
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

  // 4. Отмена заказа (Ручная клиентом или компенсационная от Саги)
  eventBus.subscribe("order.cancelled", async (event) => {
    const { orderId, userId, items } = event.payload;
    logger.info(
      "notifications-events",
      "Received order.cancelled event. Dispatching cancellation summary to stakeholders...",
      { orderId },
    );

    try {
      // А. Уведомляем Покупателя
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
      await notificationsService.sendBrowserPush(userId, title, body, orderId);

      // Б. Уведомляем Вендоров об отмене резервов и холдов
      if (items && Array.isArray(items)) {
        const uniqueVendorIds = Array.from(
          new Set(items.map((item: any) => item.vendorId).filter(Boolean)),
        ) as string[];

        for (const vendorId of uniqueVendorIds) {
          const vendorTitle = "Order Cancelled By Customer";
          const vendorBody = `Order #${orderId} has been cancelled. Your inventory items have been returned to active stock pools and escrow balance holds cleared.`;
          const mockVendorEmail = `vendor_${vendorId.substring(0, 8)}@marketplace.local`;

          await notificationsService.sendEmail(
            vendorId,
            mockVendorEmail,
            vendorTitle,
            vendorBody,
            orderId,
          );
          await notificationsService.sendBrowserPush(
            vendorId,
            vendorTitle,
            vendorBody,
            orderId,
          );
        }
      }
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch order cancellation omnichannel notice",
        { orderId, error: error.message },
      );
      throw error;
    }
  });

  // 5. Завершение доставки и эскроу-клиринга (Шаг 5 Саги)
  eventBus.subscribe("order.status_updated", async (event) => {
    const { orderId, userId, status } = event.payload;

    // Реагируем строго на финальную отгрузку посылки в руки клиенту
    if (status !== "delivered") return;

    logger.info(
      "notifications-events",
      "Received order.status_updated to 'delivered'. Dispatching success notifications...",
      { orderId },
    );

    try {
      // А. Уведомляем Покупателя о доставке
      const customerTitle = "Order Delivered!";
      const customerBody = `Your order #${orderId} has been successfully delivered and handed over. Thank you for shopping on our marketplace!`;
      const mockCustomerEmail = `user_${userId.substring(0, 8)}@marketplace.local`;

      await notificationsService.sendEmail(
        userId,
        mockCustomerEmail,
        customerTitle,
        customerBody,
        orderId,
      );
      await notificationsService.sendBrowserPush(
        userId,
        customerTitle,
        customerBody,
        orderId,
      );

      // Примечание: Для уведомления вендоров об успешном релизе денег на Шаге 5,
      // мы можем извлекать состав из связанных инвойс-сплитов биллинга на уровне сервиса,
      // либо оставить данный триггер для покупателя, так как вендоры видят изменения баланса
    } catch (error: any) {
      logger.error(
        "notifications-events",
        "Failed to dispatch order delivery success omnichannel packages",
        { orderId, error: error.message },
      );
      throw error;
    }
  });

  // 6. Запрос токена сброса пароля
  eventBus.subscribe("user.password_reset_requested", async (event) => {
    const { userId, email, token } = event.payload;
    logger.info(
      "notifications-events",
      "Received user.password_reset_requested event. Delivering recovery token...",
      { userId },
    );

    try {
      const resetUrl = `${process.env.FRONTEND_URL || "http://localhost:3000"}/reset-password?token=${token}`;
      const title = "Password Reset Request";
      const body = `You requested a password reset. Please copy your recovery token to complete the action: ${resetUrl}\nThis link expires in 1 hour.`;

      await notificationsService.sendEmail(userId, email, title, body);
      await notificationsService.sendBrowserPush(
        userId,
        "Password Reset Request Initialized",
        "Check your email for the secure link.",
      );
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
    "Notification module integration event subscribers successfully registered with full omnichannel delivery support",
  );
}
