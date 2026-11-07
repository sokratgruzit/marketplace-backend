import { Router } from "express";
import { cartController } from "./cart.controller";
import { authenticateJWT } from "../../shared/auth.middleware";

const router = Router();

// Все роуты корзины требуют обязательной авторизации через JWT
router.post("/items", authenticateJWT, cartController.addItem);
router.get("/", authenticateJWT, cartController.getCart);
router.delete("/items/:productId", authenticateJWT, cartController.removeItem);
router.delete("/", authenticateJWT, cartController.clearCart);

export const cartRouter = router;
