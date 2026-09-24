import { eq } from "drizzle-orm";
import { db } from "../../config/database";
import { inventories } from "./inventory.schema";
import { eventBus } from "../../shared/event-bus"; // Imported our high-performance Redis EventBus
import { logger } from "../../shared/logger";

export class InventoryService {
  /**
   * Initialize a stock record for a newly created product
   */
  async initializeProductStock(productId: string): Promise<any> {
    try {
      const [existing] = await db
        .select()
        .from(inventories)
        .where(eq(inventories.productId, productId))
        .limit(1);

      if (existing) return existing;

      const [newStock] = await db
        .insert(inventories)
        .values({
          productId,
          stock: 0,
          reserved: 0,
        })
        .returning();

      logger.info(
        "inventory-service",
        "Stock record successfully initialized for product",
        { productId },
      );
      return newStock;
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to initialize product stock record",
        { error: error.message, productId },
      );
      throw error;
    }
  }

  /**
   * Add physical stock to a product (Vendor fulfillment)
   * Автоматически создает запись на складе, если это первое пополнение товара!
   */
  async addStock(productId: string, amount: number): Promise<any> {
    if (amount <= 0) {
      throw new Error("Stock fulfillment amount must be greater than zero");
    }

    try {
      const updatedStock = await db.transaction(async (tx) => {
        let [stockRecord] = await tx
          .select()
          .from(inventories)
          .where(eq(inventories.productId, productId))
          .for("update") // Pessimistic lock
          .limit(1);

        // ИСПРАВЛЕНИЕ: Если записи на складе еще нет — атомарно создаем её со стартовым нулем
        if (!stockRecord) {
          logger.info(
            "inventory-service",
            "First-time stock expansion detected. Initializing row...",
            { productId },
          );
          const [newRow] = await tx
            .insert(inventories)
            .values({
              productId,
              stock: 0,
              reserved: 0,
            })
            .returning();

          stockRecord = newRow;
        }

        // Теперь безопасно обновляем остатки на складе
        const [updated] = await tx
          .update(inventories)
          .set({
            stock: stockRecord.stock + amount,
            updatedAt: new Date(),
          })
          .where(eq(inventories.productId, productId))
          .returning();

        return updated;
      });

      logger.info(
        "inventory-service",
        "Product stock level replenished successfully",
        { productId, addedAmount: amount },
      );

      // Отправляем изменения в Redis шину
      await eventBus.publish("inventory", "inventory.stock_updated", {
        productId: updatedStock.productId,
        availableStock: updatedStock.stock - updatedStock.reserved,
      });

      return updatedStock;
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to replenish product stock level",
        { error: error.message, productId },
      );
      throw error;
    }
  }

  /**
   * Set absolute stock level for a product (Override current stock during audit/management)
   */
  async updateAbsoluteStock(
    productId: string,
    exactAmount: number,
  ): Promise<any> {
    if (exactAmount < 0) {
      throw new Error("Absolute stock level cannot be negative");
    }

    try {
      const updatedStock = await db.transaction(async (tx) => {
        const [stockRecord] = await tx
          .select()
          .from(inventories)
          .where(eq(inventories.productId, productId))
          .for("update")
          .limit(1);

        if (!stockRecord) {
          throw new Error(
            `Inventory record not found for product ID: ${productId}`,
          );
        }

        // Integrity check: Physical stock cannot drop below items already locked by users
        if (exactAmount < stockRecord.reserved) {
          throw new Error(
            `Cannot set stock to ${exactAmount} because ${stockRecord.reserved} items are currently reserved by customers`,
          );
        }

        const [updated] = await tx
          .update(inventories)
          .set({
            stock: exactAmount,
            updatedAt: new Date(),
          })
          .where(eq(inventories.productId, productId))
          .returning();

        return updated;
      });

      logger.info(
        "inventory-service",
        "Absolute stock level updated successfully",
        { productId, exactAmount },
      );

      // ASYNCHRONOUS HIGHWAY: Fire absolute stock updates instantly to Redis
      await eventBus.publish("inventory", "inventory.stock_updated", {
        productId: updatedStock.productId,
        availableStock: updatedStock.stock - updatedStock.reserved,
      });

      return updatedStock;
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to update absolute stock level",
        { error: error.message, productId },
      );
      throw error;
    }
  }

  /**
   * Get current stock levels for a specific product
   */
  async getStockByProductId(productId: string): Promise<any | null> {
    try {
      const [stockRecord] = await db
        .select()
        .from(inventories)
        .where(eq(inventories.productId, productId))
        .limit(1);

      return stockRecord || null;
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to fetch stock levels by product ID",
        { error: error.message, productId },
      );
      throw error;
    }
  }

  /**
   * Temporarily reserve stock during checkout process (Prevents Overselling via FOR UPDATE lock)
   */
  async reserveStock(productId: string, quantity: number): Promise<void> {
    if (quantity <= 0) {
      throw new Error("Reservation quantity must be greater than zero");
    }

    try {
      const updatedStock = await db.transaction(async (tx) => {
        const [stockRecord] = await tx
          .select()
          .from(inventories)
          .where(eq(inventories.productId, productId))
          .for("update")
          .limit(1);

        if (!stockRecord) {
          throw new Error(
            `Inventory record not found for product ID: ${productId}`,
          );
        }

        const availableStock = stockRecord.stock - stockRecord.reserved;
        if (availableStock < quantity) {
          throw new Error(
            `Insufficient stock available for product ID: ${productId}. Requested: ${quantity}, Available: ${availableStock}`,
          );
        }

        const [updated] = await tx
          .update(inventories)
          .set({
            reserved: stockRecord.reserved + quantity,
            updatedAt: new Date(),
          })
          .where(eq(inventories.productId, productId))
          .returning();

        return updated;
      });

      logger.info("inventory-service", "Product stock successfully reserved", {
        productId,
        quantity,
      });

      // Notify external modules that available stock changed
      await eventBus.publish("inventory", "inventory.stock_updated", {
        productId: updatedStock.productId,
        availableStock: updatedStock.stock - updatedStock.reserved,
      });
    } catch (error: any) {
      logger.error("inventory-service", "Stock reservation operation failed", {
        error: error.message,
        productId,
      });
      throw error;
    }
  }

  /**
   * Confirm and permanently deduct inventory after successful order payment
   */
  async confirmReservation(productId: string, quantity: number): Promise<void> {
    try {
      const updatedStock = await db.transaction(async (tx) => {
        const [stockRecord] = await tx
          .select()
          .from(inventories)
          .where(eq(inventories.productId, productId))
          .for("update")
          .limit(1);

        if (!stockRecord) {
          throw new Error(
            `Inventory record not found for product ID: ${productId}`,
          );
        }

        const [updated] = await tx
          .update(inventories)
          .set({
            stock: stockRecord.stock - quantity,
            reserved: Math.max(0, stockRecord.reserved - quantity),
            updatedAt: new Date(),
          })
          .where(eq(inventories.productId, productId))
          .returning();

        return updated;
      });

      logger.info(
        "inventory-service",
        "Product reservation successfully committed to stock deduction",
        { productId, quantity },
      );

      // Notify external modules that absolute stock changed
      await eventBus.publish("inventory", "inventory.stock_updated", {
        productId: updatedStock.productId,
        availableStock: updatedStock.stock - updatedStock.reserved,
      });
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to commit inventory reservation deduction",
        { error: error.message, productId },
      );
      throw error;
    }
  }

  /**
   * Release reservation and return items back to available stock pool upon order cancellation
   */
  async releaseReservation(productId: string, quantity: number): Promise<void> {
    try {
      const updatedStock = await db.transaction(async (tx) => {
        const [stockRecord] = await tx
          .select()
          .from(inventories)
          .where(eq(inventories.productId, productId))
          .for("update")
          .limit(1);

        if (!stockRecord) {
          throw new Error(
            `Inventory record not found for product ID: ${productId}`,
          );
        }

        const [updated] = await tx
          .update(inventories)
          .set({
            reserved: Math.max(0, stockRecord.reserved - quantity),
            updatedAt: new Date(),
          })
          .where(eq(inventories.productId, productId))
          .returning();

        return updated;
      });

      logger.info(
        "inventory-service",
        "Product reservation successfully released back to pool",
        { productId, quantity },
      );

      // Notify external modules that reservation pool cleared up
      await eventBus.publish("inventory", "inventory.stock_updated", {
        productId: updatedStock.productId,
        availableStock: updatedStock.stock - updatedStock.reserved,
      });
    } catch (error: any) {
      logger.error(
        "inventory-service",
        "Failed to release stock reservation pool",
        { error: error.message, productId },
      );
      throw error;
    }
  }
}
export const inventoryService = new InventoryService();
