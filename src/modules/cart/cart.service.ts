import { eq, and } from "drizzle-orm";
import { db } from "../../config/database";
import { cartItems } from "./cart.schema";
import { logger } from "../../shared/logger";

export class CartService {
  /**
   * Добавить товар в корзину пользователя или изменить его количество на дельту
   */
  async addItem(userId: string, productId: string, quantity: number = 1) {
    const [existingItem] = await db
      .select()
      .from(cartItems)
      .where(
        and(eq(cartItems.userId, userId), eq(cartItems.productId, productId)),
      )
      .limit(1);

    if (existingItem) {
      const newQuantity = existingItem.quantity + quantity;

      if (newQuantity <= 0) {
        return this.removeItem(userId, productId);
      }

      const [updatedItem] = await db
        .update(cartItems)
        .set({ quantity: newQuantity, updatedAt: new Date() })
        .where(eq(cartItems.id, existingItem.id))
        .returning();

      logger.info(
        "cart-service",
        `Updated product ${productId} quantity to ${newQuantity} for user ${userId}`,
      );
      return updatedItem;
    }

    if (quantity <= 0) {
      throw new Error("Quantity must be greater than zero for a new cart item");
    }

    const [newItem] = await db
      .insert(cartItems)
      .values({ userId, productId, quantity })
      .returning();

    logger.info(
      "cart-service",
      `Added new product ${productId} to cart for user ${userId}`,
    );
    return newItem;
  }

  /**
   * Получить все элементы корзины конкретного пользователя
   */
  async getCart(userId: string) {
    return db.select().from(cartItems).where(eq(cartItems.userId, userId));
  }

  /**
   * Полностью удалить товар из корзины
   */
  async removeItem(userId: string, productId: string) {
    await db
      .delete(cartItems)
      .where(
        and(eq(cartItems.userId, userId), eq(cartItems.productId, productId)),
      );

    logger.info(
      "cart-service",
      `Removed product ${productId} from cart for user ${userId}`,
    );
    return { success: true };
  }

  /**
   * Completely clear all items from a user's cart (Invoked by order events)
   */
  async clearCart(userId: string): Promise<void> {
    try {
      await db.delete(cartItems).where(eq(cartItems.userId, userId));

      logger.info(
        "cart-service",
        `Cart successfully cleared for user ${userId}`,
      );
    } catch (error: any) {
      logger.error("cart-service", `Failed to clear user cart`, {
        error: error.message,
        userId,
      });
      throw error;
    }
  }
}

export const cartService = new CartService();
