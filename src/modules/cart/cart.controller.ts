import { Request, Response } from "express";
import { cartService } from "./cart.service";
import { logger } from "../../shared/logger";

export class CartController {
  /**
   * HTTP-обработчик добавления товара в корзину
   */
  async addItem(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      // 1. Проверяем роль: в корзину могут добавлять только покупатели
      if (!currentUser || currentUser.role !== "customer") {
        logger.warn(
          "cart-controller",
          `Access denied for user ${currentUser?.id}: only customers can manage cart`,
        );
        return res.status(403).json({
          error: "Access denied: Only customers can use the shopping cart",
        });
      }

      const { productId, quantity } = req.body;

      if (!productId) {
        return res
          .status(400)
          .json({ error: "Missing required field: productId" });
      }

      // 2. Вызываем сервис и передаем userId из JWT-токена
      const result = await cartService.addItem(
        currentUser.id,
        productId,
        quantity || 1,
      );
      return res.status(201).json(result);
    } catch (error: any) {
      logger.error("cart-controller", "Failed to add item to cart", {
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик просмотра своей корзины
   */
  async getCart(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (!currentUser || currentUser.role !== "customer") {
        return res
          .status(403)
          .json({ error: "Access denied: Only customers can view the cart" });
      }

      const result = await cartService.getCart(currentUser.id);
      return res.status(200).json(result);
    } catch (error: any) {
      logger.error("cart-controller", "Failed to fetch cart", {
        error: error.message,
      });
      return res.status(500).json({ error: "Internal server error" });
    }
  }

  /**
   * HTTP-обработчик удаления товара из корзины
   */
  async removeItem(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (!currentUser || currentUser.role !== "customer") {
        return res
          .status(403)
          .json({ error: "Access denied: Only customers can modify the cart" });
      }

      const productId = req.params.productId as string;

      if (!productId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: productId" });
      }

      const result = await cartService.removeItem(currentUser.id, productId);
      return res.status(200).json(result);
    } catch (error: any) {
      logger.error("cart-controller", "Failed to remove item from cart", {
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик полной очистки корзины пользователя (Публичный для авторизованных покупателей)
   */
  async clearCart(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (!currentUser || currentUser.role !== "customer") {
        return res
          .status(403)
          .json({ error: "Access denied: Only customers can clear the cart" });
      }

      await cartService.clearCart(currentUser.id);

      return res.status(200).json({ success: true });
    } catch (error: any) {
      logger.error("cart-controller", "Failed to clear cart", {
        error: error.message,
        userId: req.user?.id,
      });
      return res.status(500).json({ error: "Internal server error" });
    }
  }
}

export const cartController = new CartController();
