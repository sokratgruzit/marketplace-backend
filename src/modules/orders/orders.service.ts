import { eq, and } from "drizzle-orm";
import { db } from "../../config/database";
import { orders, orderItems } from "./orders.schema";
import { VALID_ORDER_STATUSES, OrderStatus } from "./orders.types";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";
import { sagaService } from "../saga/saga.service";
import { IStructuredAddress } from "../saga/saga.types"; // Легальный импорт типа из Саги

export interface CreateOrderItemInput {
  productId: string;
  vendorId: string;
  price: number; // in cents
  quantity: number;
  // Добавили физические параметры во входящий интерфейс состава заказа
  weight: number;
  length: number;
  width: number;
  height: number;
  isFragile: boolean;
}

export class OrdersService {
  /**
   * Place a new order
   */
  async createOrder(
    userId: string,
    items: CreateOrderItemInput[],
    shippingAddress: IStructuredAddress, // Изменили тип со string на IStructuredAddress
    pickupAddress: IStructuredAddress, // Изменили тип со string на IStructuredAddress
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
            shippingAddress: shippingAddress as any, // Приведение к any для корректного сохранения jsonb в схему
            pickupAddress: pickupAddress as any,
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

      // Синхронный вызов саги — типы теперь сходятся один в один
      await sagaService.startOrderSaga({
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
          // Прокидываем физические параметры в payload Саги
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
        { orderId, userId },
      );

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
