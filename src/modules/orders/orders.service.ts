import { eq, and } from "drizzle-orm";
import { db } from "../../config/database";
import { orders, orderItems } from "./orders.schema";
import { VALID_ORDER_STATUSES, OrderStatus } from "./orders.types";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";
import { sagaService } from "../saga/saga.service";

export interface CreateOrderItemInput {
  productId: string;
  vendorId: string;
  price: number; // in cents
  quantity: number;
}

export class OrdersService {
  /**
   * Place a new order
   */
  async createOrder(
    userId: string,
    items: CreateOrderItemInput[],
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
          })
          .returning();

        const itemsToInsert = items.map((item) => ({
          orderId: insertedOrder.id,
          productId: item.productId,
          vendorId: item.vendorId,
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

      // await eventBus.publish("orders", "order.created", {
      //   orderId: newOrder.id,
      //   userId: newOrder.userId,
      //   totalPrice: newOrder.totalPrice,
      //   items: items.map((i) => ({
      //     productId: i.productId,
      //     vendorId: i.vendorId,
      //     price: i.price,
      //     quantity: i.quantity,
      //   })),
      // });

      await sagaService.startOrderSaga({
        orderId: newOrder.id,
        userId: newOrder.userId,
        totalPrice: newOrder.totalPrice,
        items: items.map((i) => ({
          productId: i.productId,
          vendorId: i.vendorId,
          price: i.price,
          quantity: i.quantity,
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
      return await db
        .select()
        .from(orders)
        .where(eq(orders.userId, userId))
        .orderBy(orders.createdAt);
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
    // Fail fast if an invalid status parameter is passed to the service layer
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
      // ИСПРАВЛЕНИЕ: Если отмену запросила система, выбираем заказ только по orderId без фильтра по userId
      const queryCondition =
        userId === "system_compensation"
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

      const [cancelledOrder] = await db
        .update(orders)
        .set({ status: OrderStatus.CANCELLED, updatedAt: new Date() })
        .where(eq(orders.id, orderId))
        .returning();

      logger.info(
        "orders-service",
        "Order status successfully updated to cancelled pool",
        {
          orderId,
          userId,
        },
      );

      // Передаем полные метаданные товаров, чтобы биллинг/инвентарь знали, что именно мы откатываем
      // Для этого поднимем позиции заказа из базы данных перед публикацией
      const itemsRecords = await db
        .select()
        .from(orderItems)
        .where(eq(orderItems.orderId, orderId));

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
}

export const ordersService = new OrdersService();
