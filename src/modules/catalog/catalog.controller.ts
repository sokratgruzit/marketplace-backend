import { Request, Response } from "express";
import { catalogService } from "./catalog.service";
import { logger } from "../../shared/logger";

export class CatalogController {
  /**
   * HTTP-обработчик создания категории (Только для роли 'admin')
   */
  async createCategory(req: Request, res: Response): Promise<any> {
    try {
      // 1. Проверяем роль пользователя, которую расшифровал наш Auth Middleware
      const currentUser = req.user;

      if (!currentUser || currentUser.role !== "admin") {
        logger.warn(
          "catalog-controller",
          `Access denied for user ${currentUser?.id}: insufficient permissions`,
        );
        return res.status(403).json({
          error: "Access denied: Only administrators can manage categories",
        });
      }

      // ФИКС: Достаем description из тела запроса
      const { name, parentId, description } = req.body;

      // Валидация обязательных полей
      if (!name) {
        return res.status(400).json({ error: "Missing required field: name" });
      }

      // 2. Вызываем бизнес-логику из сервиса, пробрасывая описание третьим параметром
      const result = await catalogService.createCategory(
        name,
        parentId || null,
        description || null,
      );
      return res.status(201).json(result);
    } catch (error: any) {
      logger.error("catalog-controller", "Category creation failed", {
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик получения списка всех категорий (Публичный)
   */
  async getAllCategories(req: Request, res: Response): Promise<any> {
    try {
      const result = await catalogService.getAllCategories();
      return res.status(200).json(result);
    } catch (error: any) {
      logger.error("catalog-controller", "Failed to fetch categories", {
        error: error.message,
      });
      return res.status(500).json({ error: "Internal server error" });
    }
  }
  /**
   * HTTP-обработчик создания товара (Только для роли 'vendor')
   */
  async createProduct(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      // 1. Защита по роли: пускаем только продавцов
      if (!currentUser || currentUser.role !== "vendor") {
        logger.warn(
          "catalog-controller",
          `Access denied for user ${currentUser?.id}: only vendors can create products`,
        );
        return res
          .status(403)
          .json({ error: "Access denied: Only vendors can manage products" });
      }

      // ФИКС: Достаем физические параметры веса и габаритов из тела запроса
      const {
        title,
        price,
        categoryId,
        description,
        mainImage,
        weight,
        length,
        width,
        height,
      } = req.body;

      // Базовая валидация данных
      if (!title || price === undefined) {
        return res
          .status(400)
          .json({ error: "Missing required fields: title, price" });
      }

      if (typeof price !== "number" || price <= 0 || !Number.isInteger(price)) {
        return res.status(400).json({
          error: "Invalid price: must be a positive integer (in cents/kopecks)",
        });
      }

      // 2. Вызываем сервис, передавая vendorId из JWT-токена и все новые логистические поля
      const result = await catalogService.createProduct(
        currentUser.id,
        title,
        price,
        categoryId || null,
        description || null,
        mainImage || null,
        weight !== undefined ? Number(weight) : 0,
        length !== undefined ? Number(length) : 0,
        width !== undefined ? Number(width) : 0,
        height !== undefined ? Number(height) : 0,
      );

      return res.status(201).json(result);
    } catch (error: any) {
      logger.error("catalog-controller", "Product creation failed", {
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик обновления товара (Владелец 'vendor' или 'admin')
   */
  async updateProduct(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (
        !currentUser ||
        (currentUser.role !== "vendor" && currentUser.role !== "admin")
      ) {
        return res.status(403).json({
          error:
            "Access denied: Only vendors or administrators can update products",
        });
      }

      const productId = req.params.id as string;
      if (!productId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: id" });
      }

      const {
        title,
        price,
        categoryId,
        description,
        mainImage,
        weight,
        length,
        width,
        height,
      } = req.body;

      if (
        price !== undefined &&
        (typeof price !== "number" || price <= 0 || !Number.isInteger(price))
      ) {
        return res.status(400).json({
          error: "Invalid price: must be a positive integer (in cents/kopecks)",
        });
      }

      const result = await catalogService.updateProduct(
        productId,
        currentUser.id,
        currentUser.role,
        {
          title,
          price,
          categoryId,
          description,
          mainImage,
          weight: weight !== undefined ? Number(weight) : undefined,
          length: length !== undefined ? Number(length) : undefined,
          width: width !== undefined ? Number(width) : undefined,
          height: height !== undefined ? Number(height) : undefined,
        },
      );

      return res.status(200).json(result);
    } catch (error: any) {
      if (error.message === "Product not found") {
        return res.status(404).json({ error: "Product not found" });
      }
      if (error.message.startsWith("Forbidden")) {
        return res.status(403).json({ error: error.message });
      }
      logger.error("catalog-controller", "Product update failed", {
        productId: req.params.id,
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик удаления товара (Владелец 'vendor' или 'admin')
   */
  async deleteProduct(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (
        !currentUser ||
        (currentUser.role !== "vendor" && currentUser.role !== "admin")
      ) {
        return res.status(403).json({
          error:
            "Access denied: Only vendors or administrators can delete products",
        });
      }

      const productId = req.params.id as string;
      if (!productId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: id" });
      }

      const result = await catalogService.deleteProduct(
        productId,
        currentUser.id,
        currentUser.role,
      );

      return res.status(200).json({
        success: true,
        data: result,
      });
    } catch (error: any) {
      if (error.message === "Product not found") {
        return res.status(404).json({ error: "Product not found" });
      }
      if (error.message.startsWith("Forbidden")) {
        return res.status(403).json({ error: error.message });
      }
      logger.error("catalog-controller", "Product deletion failed", {
        productId: req.params.id,
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик получения всех товаров (Публичный с пагинацией и фильтрами)
   */
  async getAllProducts(req: Request, res: Response): Promise<any> {
    try {
      const {
        categoryId,
        vendorId,
        page,
        limit,
        onlyAvailable,
        title,
        search,
      } = req.query;

      const targetSearchTitle = (title || search) as string;

      const result = await catalogService.getAllProducts({
        categoryId: categoryId as string,
        vendorId: vendorId as string,
        page: page ? Number(page) : undefined,
        limit: limit ? Number(limit) : undefined,
        onlyAvailable: onlyAvailable === "true" || onlyAvailable === "1",
        title: targetSearchTitle, // FIXED: Прокинули строку поиска в рабочую версию сервиса
      });

      return res.status(200).json({
        success: true,
        data: result.items,
        meta: result.meta,
      });
    } catch (error: any) {
      logger.error("catalog-controller", "Failed to fetch products", {
        error: error.message,
      });
      return res.status(500).json({ error: "Internal server error" });
    }
  }

  /**
   * HTTP-обработчик получения одного товара по его ID (Публичный)
   */
  async getProductById(req: Request, res: Response): Promise<any> {
    try {
      const productId = req.params.id as string;

      if (!productId) {
        return res
          .status(400)
          .json({ error: "Missing required parameter: id" });
      }

      const product = await catalogService.getProductById(productId);

      return res.status(200).json({
        success: true,
        data: product,
      });
    } catch (error: any) {
      if (error.message === "Product not found") {
        return res.status(404).json({ error: "Product not found" });
      }
      logger.error(
        "catalog-controller",
        "Failed to fetch single product details",
        {
          productId: req.params.id,
          error: error.message,
        },
      );
      return res.status(500).json({ error: "Internal server error" });
    }
  }
}

export const catalogController = new CatalogController();
