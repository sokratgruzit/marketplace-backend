import { eq, and, desc, inArray } from "drizzle-orm";
import { db } from "../../config/database";
import { orders, orderItems } from "./orders.schema";
import { VALID_ORDER_STATUSES, OrderStatus } from "./orders.types";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";
import {
  IStructuredAddress,
  SagaStatus,
  OrderSagaStep,
} from "../saga/saga.types";
import { sagaProcesses } from "../saga/saga.schema";

export interface CreateOrderItemInput {
  productId: string;
  vendorId: string;
  title?: string;
  mainImage?: string | null;
  price: number; // in cents
  quantity: number;
  weight: number;
  length: number;
  width: number;
  height: number;
  isFragile: boolean;
}

export class OrdersService {
  /**
   * Place a new order and trigger checkout via fast-track Redis EventBus
   */
  async createOrder(
    userId: string,
    items: CreateOrderItemInput[],
    shippingAddress: IStructuredAddress,
    pickupAddress: IStructuredAddress,
  ): Promise<any> {
    if (!items || items.length === 0) {
      throw new Error("Cannot create an order with an empty items list");
    }

    const totalPrice = items.reduce(
      (sum, item) => sum + item.price * item.quantity,
      0,
    );

    try {
      const newOrder = await db.transaction(async (tx) => {
        const [insertedOrder] = await tx
          .insert(orders)
          .values({
            userId,
            totalPrice,
            status: OrderStatus.PENDING,
            shippingAddress: shippingAddress as any,
            pickupAddress: pickupAddress as any,
          })
          .returning();

        const itemsToInsert = items.map((item) => ({
          orderId: insertedOrder.id,
          productId: item.productId,
          vendorId: item.vendorId,
          productTitle: item.title?.trim() || "Товар",
          productImage: item.mainImage ?? null,
          price: item.price,
          quantity: item.quantity,
        }));

        const insertedItems = await tx
          .insert(orderItems)
          .values(itemsToInsert)
          .returning();

        return {
          ...insertedOrder,
          items: insertedItems,
        };
      });

      logger.info(
        "orders-service",
        "Order successfully committed to database",
        { orderId: newOrder.id, userId },
      );

      // ЧИСТЫЙ ПРОДАКШЕН-СТАНДАРТ: Публикуем событие в Redis шину. База свободна!
      await eventBus.publish("orders", "order.created", {
        orderId: newOrder.id,
        userId: newOrder.userId,
        totalPrice: newOrder.totalPrice,
        shippingAddress,
        pickupAddress,
        items: items.map((i) => ({
          productId: i.productId,
          vendorId: i.vendorId,
          price: i.price,
          quantity: i.quantity,
          weight: i.weight,
          length: i.length,
          width: i.width,
          height: i.height,
          isFragile: i.isFragile,
        })),
      });

      return newOrder;
    } catch (error: any) {
      logger.error("orders-service", "Order creation transaction failed", {
        error: error.message,
        userId,
      });
      throw error;
    }
  }

  /**
   * Get all orders for a specific user
   */
  async getUserOrders(userId: string): Promise<any[]> {
    try {
      const userOrders = await db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(desc(orders.createdAt));

      if (userOrders.length === 0) return [];

      const orderIds = userOrders.map((o) => o.id);
      const allItems = await db
        .select()
        .from(orderItems)
        .where(inArray(orderItems.orderId, orderIds));

      const itemsByOrderId = new Map<string, any[]>();
      for (const item of allItems) {
        const list = itemsByOrderId.get(item.orderId) ?? [];
        list.push(item);
        itemsByOrderId.set(item.orderId, list);
      }

      return userOrders.map((order) => ({
        ...order,
        items: itemsByOrderId.get(order.id) ?? [],
      }));
    } catch (error: any) {
      logger.error("orders-service", "Failed to fetch user orders", {
        error: error.message,
        userId,
      });
      throw error;
    }
  }

  /**
   * Get a single order with its nested items
   */
  async getOrderById(orderId: string, userId: string): Promise<any | null> {
    try {
      const [orderRecord] = await db
        .select()
        .from(orders)
        .where(and(eq(orders.id, orderId), eq(orders.userId, userId)));

      if (!orderRecord) return null;

      const itemsRecords = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

      return {
        ...orderRecord,
        items: itemsRecords,
      };
    } catch (error: any) {
      logger.error("orders-service", "Failed to fetch order details", {
        error: error.message,
        orderId,
        userId,
      });
      throw error;
    }
  }

  /**
   * Update order status and emit status change event
   */
  async updateStatus(orderId: string, status: string): Promise<any> {
    if (!VALID_ORDER_STATUSES.includes(status)) {
      throw new Error(
        `Invalid status conversion target: '${status}'. Allowed values are: ${VALID_ORDER_STATUSES.join(", ")}`,
      );
    }

    try {
      const [updatedOrder] = await db
        .update(orders)
        .set({ status, updatedAt: new Date() })
        .where(eq(orders.id, orderId))
        .returning();

      if (!updatedOrder) {
        throw new Error(`Order with ID ${orderId} not found`);
      }

      logger.info("orders-service", "Order status updated successfully", {
        orderId,
        status,
      });

      // Переводим изменение статуса на рельсы Redis
      await eventBus.publish("orders", "order.status_updated", {
        orderId: updatedOrder.id,
        userId: updatedOrder.userId,
        status: updatedOrder.status,
      });

      return updatedOrder;
    } catch (error: any) {
      logger.error("orders-service", "Failed to update order status", {
        error: error.message,
        orderId,
        status,
      });
      throw error;
    }
  }
  /**
   * Cancel order by customer or by system compensation policy
   */
  async cancelOrder(orderId: string, userId: string): Promise<any> {
    try {
      const isSystemCompensation = userId === "system_compensation";

      const queryCondition = isSystemCompensation
        ? eq(orders.id, orderId)
        : and(eq(orders.id, orderId), eq(orders.userId, userId));

      const [existingOrder] = await db
        .select()
        .from(orders)
        .where(queryCondition)
        .limit(1);

      if (!existingOrder) {
        throw new Error("Order not found or access denied");
      }

      if (existingOrder.status !== OrderStatus.PENDING) {
        throw new Error(
          `Cannot cancel an order that is already in '${existingOrder.status}' status`,
        );
      }

      const itemsRecords = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

      // Запускаем атомарную транзакцию для синхронизации отмены с распределенным оркестратором
      const cancelledOrder = await db.transaction(async (tx) => {
        // Если отмена инициирована пользователем, мы обязаны перехватить и остановить Сагу
        if (!isSystemCompensation) {
          // 1. Применяем пессимистичную блокировку FOR UPDATE на состояние Саги
          const [associatedSaga] = await tx
            .select()
            .from(sagaProcesses)
            .where(eq(sagaProcesses.orderId, orderId))
            .for("update")
            .limit(1);

          if (associatedSaga) {
            // Если сага уже успела финализироваться оплатой — запрещаем отмену
            if (associatedSaga.status === SagaStatus.COMPLETED) {
              throw new Error(
                "Cannot cancel order because payment has already been completed and settled",
              );
            }

            // 2. Ломаем стейт-машину Саги, чтобы BullMQ воркер проигнорировал любые другие тригеры
            await tx
              .update(sagaProcesses)
              .set({
                status: SagaStatus.FAILED,
                currentStep: OrderSagaStep.CANCELLED,
                errorLog:
                  "Order cancelled manually by the customer via HTTP route context",
                updatedAt: new Date(),
              })
              .where(eq(sagaProcesses.id, associatedSaga.id));

            logger.info(
              "orders-service",
              "Saga process state engine intercepted and moved to FAILED/CANCELLED",
              { orderId, sagaId: associatedSaga.id },
            );

            // 3. Вытаскиваем накопленные Сагой метаданные из JSONB (инвойс)
            const invoiceId = existingOrder.invoiceId || null;

            // 4. Генерируем веер асинхронных команд отката в Redis
            // Освобождаем складские резервы
            for (const item of itemsRecords) {
              await eventBus.publish(
                "orders",
                "inventory.release_reservation_command",
                {
                  productId: item.productId,
                  quantity: item.quantity,
                },
              );
            }

            // Если Сага успела выставить инвойс на шаге 2 — даем команду Биллингу его аннулировать
            if (invoiceId) {
              await eventBus.publish(
                "orders",
                "billing.cancel_invoice_command",
                {
                  invoiceId,
                },
              );
            }
          }
        }

        // Обновляем статус самого заголовка заказа
        const [updatedOrder] = await tx
          .update(orders)
          .set({ status: OrderStatus.CANCELLED, updatedAt: new Date() })
          .where(eq(orders.id, orderId))
          .returning();

        return updatedOrder;
      });

      logger.info(
        "orders-service",
        "Order status successfully updated to cancelled pool",
        { orderId, userId },
      );

      // Публикуем финальное интеграционное событие отмены заказа для внешних доменов (метрики, аналитика)
      await eventBus.publish("orders", "order.cancelled", {
        orderId: cancelledOrder.id,
        userId: cancelledOrder.userId,
        status: cancelledOrder.status,
        items: itemsRecords.map((i) => ({
          productId: i.productId,
          vendorId: i.vendorId,
          price: i.price,
          quantity: i.quantity,
        })),
      });

      return cancelledOrder;
    } catch (error: any) {
      logger.error("orders-service", "Failed to cancel order", {
        error: error.message,
        orderId,
        userId,
      });
      throw error;
    }
  }

  /**
   * Получение всех заказов, содержащих товары конкретного продавца (vendor)
   */
  async getVendorOrders(vendorId: string): Promise<any[]> {
    try {
      const vendorItems = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.vendorId, vendorId));

      if (vendorItems.length === 0) return [];

      const orderIds = Array.from(
        new Set(vendorItems.map((item) => item.orderId)),
      );

      const vendorOrders = await db
        .select()
        .from(orders)
        .where(inArray(orders.id, orderIds))
        .orderBy(desc(orders.createdAt));

      const itemsByOrderId = new Map<string, any[]>();
      for (const item of vendorItems) {
        const list = itemsByOrderId.get(item.orderId) ?? [];
        list.push(item);
        itemsByOrderId.set(item.orderId, list);
      }

      return vendorOrders.map((order) => {
        const items = itemsByOrderId.get(order.id) ?? [];
        const vendorTotal = items.reduce(
          (sum, item) => sum + item.price * item.quantity,
          0,
        );

        return {
          ...order,
          items,
          vendorTotal,
        };
      });
    } catch (error: any) {
      logger.error("orders-service", "Failed to fetch vendor orders", {
        error: error.message,
        vendorId,
      });
      throw error;
    }
  }

  /**
   * Обновление статуса заказа и трек-номера продавцом (vendor)
   */
  async updateVendorOrderStatus(
    orderId: string,
    vendorId: string,
    status: string,
    trackingNumber?: string,
  ): Promise<any> {
    const ALLOWED_VENDOR_STATUSES: string[] = [
      OrderStatus.CONFIRMED,
      OrderStatus.SHIPPED,
      OrderStatus.DELIVERED,
    ];

    if (!ALLOWED_VENDOR_STATUSES.includes(status)) {
      throw new Error(
        `Invalid vendor status transition: '${status}'. Allowed values: ${ALLOWED_VENDOR_STATUSES.join(", ")}`,
      );
    }

    const vendorItems = await db
      .select()
      .from(orderItems)
      .where(
        and(eq(orderItems.orderId, orderId), eq(orderItems.vendorId, vendorId)),
      );

    if (vendorItems.length === 0) {
      throw new Error("Order not found or access denied for this vendor");
    }

    const [existingOrder] = await db
      .select()
      .from(orders)
      .where(eq(orders.id, orderId))
      .limit(1);

    if (!existingOrder) {
      throw new Error(`Order with ID ${orderId} not found`);
    }

    const updatePayload: Record<string, any> = {
      status,
      updatedAt: new Date(),
    };

    if (trackingNumber !== undefined) {
      updatePayload.trackingNumber = trackingNumber.trim() || null;
    }

    const [updatedOrder] = await db
      .update(orders)
      .set(updatePayload)
      .where(eq(orders.id, orderId))
      .returning();

    logger.info("orders-service", "Vendor updated order status", {
      orderId,
      vendorId,
      status,
      trackingNumber: updatedOrder.trackingNumber,
    });

    await eventBus.publish("orders", "order.status_updated", {
      orderId: updatedOrder.id,
      userId: updatedOrder.userId,
      vendorId,
      status: updatedOrder.status,
      trackingNumber: updatedOrder.trackingNumber,
    });

    return {
      ...updatedOrder,
      items: vendorItems,
    };
  }
}

export const ordersService = new OrdersService();
