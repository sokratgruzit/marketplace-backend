import { Router } from "express";
import { catalogController } from "./catalog.controller";
import { authenticateJWT } from "../../shared/auth.middleware";

const router = Router();

// 1. Создание категории (Доступно только авторизованным админам)
router.post("/categories", authenticateJWT, catalogController.createCategory);

// 2. Получение списка всех категорий (Публичный роут для всех пользователей и гостей)
router.get("/categories", catalogController.getAllCategories);

// Создание товара (Только авторизованные продавцы/vendors)
router.post("/products", authenticateJWT, catalogController.createProduct);

// Обновление товара (Владелец товара или admin)
router.patch("/products/:id", authenticateJWT, catalogController.updateProduct);

// Удаление товара (Владелец товара или admin)
router.delete(
  "/products/:id",
  authenticateJWT,
  catalogController.deleteProduct,
);

// Получение списка всех товаров (Публичный роут с фильтрацией по query параметрам)
router.get("/products", catalogController.getAllProducts);

// Получение детальной информации о конкретном товаре по его ID (Публичный роут)
router.get("/products/:id", catalogController.getProductById);

export const catalogRouter = router;
