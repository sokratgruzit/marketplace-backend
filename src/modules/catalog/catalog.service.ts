import { eq, and, gt, sql, inArray, ilike } from "drizzle-orm"; // ДОБАВЛЕНЫ ИМПОРТЫ ОПЕРАТОРОВ ДЛЯ ФИЛЬТРОВ И КУНТЕРОВ
import { db } from "../../config/database";
import { categories, products } from "./catalog.schema";
import { logger } from "../../shared/logger";
import { eventBus } from "../../shared/event-bus";
import { slugify } from "../../shared/utils/slugify";

export interface UpdateProductInput {
  title?: string;
  price?: number;
  categoryId?: string | null;
  description?: string | null;
  mainImage?: string | null;
  weight?: number;
  length?: number;
  width?: number;
  height?: number;
}

export class CatalogService {
  /**
   * Создание новой динамической категории (Доступно только Admin)
   */
  async createCategory(
    name: string,
    parentId: string | null = null,
    description: string | null = null,
  ) {
    // 1. Проверяем, существует ли уже категория с таким именем
    const [existingCategory] = await db
      .select()
      .from(categories)
      .where(eq(categories.name, name))
      .limit(1);

    if (existingCategory) {
      logger.warn(
        "catalog-service",
        `Category creation failed: name '${name}' already exists`,
      );
      throw new Error("Category with this name already exists");
    }

    // 2. Если указан parentId, проверяем существование родительской категории
    if (parentId) {
      const [parentCategory] = await db
        .select()
        .from(categories)
        .where(eq(categories.id, parentId))
        .limit(1);

      if (!parentCategory) {
        logger.warn(
          "catalog-service",
          `Category creation failed: parentId '${parentId}' not found`,
        );
        throw new Error("Parent category not found");
      }
    }

    // 3. ГЕНЕРАЦИЯ И ЦИКЛ УНИКАЛЬНОСТИ СЛАГА КАТЕГОРИИ
    const baseSlug = slugify(name);
    let finalSlug = baseSlug;
    let counter = 1;
    let isSlugUnique = false;

    while (!isSlugUnique) {
      const [existingCategoryWithSlug] = await db
        .select()
        .from(categories)
        .where(eq(categories.slug, finalSlug))
        .limit(1);

      if (!existingCategoryWithSlug) {
        isSlugUnique = true;
      } else {
        finalSlug = `${baseSlug}-${counter}`;
        counter++;
      }
    }

    // 4. Сохраняем в базу данных Supabase с описанием и уникальным слагом
    const [newCategory] = await db
      .insert(categories)
      .values({
        name,
        parentId,
        slug: finalSlug,
        description,
      })
      .returning();

    logger.info(
      "catalog-service",
      `Category '${name}' successfully created with ID: ${newCategory.id} and Slug: ${newCategory.slug}`,
    );
    return newCategory;
  }

  /**
   * Получение всего списка категорий в виде плоского массива
   */
  async getAllCategories() {
    return db.select().from(categories);
  }

  /**
   * Создание нового товара продавцом
   */
  async createProduct(
    vendorId: string,
    title: string,
    price: number,
    categoryId: string | null = null,
    description: string | null = null,
    mainImage: string | null = null,
    weight: number = 0,
    length: number = 0,
    width: number = 0,
    height: number = 0,
  ) {
    // 1. ГЕНЕРАЦИЯ И ЦИКЛ УНИКАЛЬНОСТИ СЛАГА ТОВАРА
    const baseSlug = slugify(title);
    let finalSlug = baseSlug;
    let counter = 1;
    let isSlugUnique = false;

    while (!isSlugUnique) {
      const [existingProductWithSlug] = await db
        .select()
        .from(products)
        .where(eq(products.slug, finalSlug))
        .limit(1);

      if (!existingProductWithSlug) {
        isSlugUnique = true;
      } else {
        finalSlug = `${baseSlug}-${counter}`;
        counter++;
      }
    }

    // 2. Сохраняем товар в базу данных Supabase в схему 'catalog'
    const [newProduct] = await db
      .insert(products)
      .values({
        vendorId,
        title,
        price,
        categoryId,
        description,
        mainImage,
        slug: finalSlug,
        weight,
        length,
        width,
        height,
      })
      .returning();

    logger.info(
      "catalog-service",
      `Product '${title}' successfully created by vendor ${vendorId} with ID: ${newProduct.id} and Slug: ${newProduct.slug}`,
    );

    // 3. Публикуем интеграционное событие в EventBus (для автоматического создания ячейки остатков на складе)
    await eventBus.publish("catalog", "catalog.product_created", {
      productId: newProduct.id,
      vendorId: newProduct.vendorId,
      title: newProduct.title,
      price: newProduct.price,
    });

    return newProduct;
  }
  /**
   * Обновление товара владельцем (vendor) или администратором (admin)
   */
  async updateProduct(
    productId: string,
    userId: string,
    userRole: string,
    data: UpdateProductInput,
  ) {
    const existingProduct = await this.getProductById(productId);

    if (userRole !== "admin" && existingProduct.vendorId !== userId) {
      logger.warn(
        "catalog-service",
        `Unauthorized product update attempt: user ${userId} tried to update product ${productId}`,
      );
      throw new Error("Forbidden: You can only update your own products");
    }

    const updatePayload: Record<string, any> = {
      updatedAt: new Date(),
    };

    if (data.title !== undefined && data.title.trim() !== "") {
      const trimmedTitle = data.title.trim();
      updatePayload.title = trimmedTitle;
      if (trimmedTitle !== existingProduct.title) {
        const baseSlug = slugify(trimmedTitle);
        let finalSlug = baseSlug;
        let counter = 1;
        let isSlugUnique = false;

        while (!isSlugUnique) {
          const [existingProductWithSlug] = await db
            .select()
            .from(products)
            .where(eq(products.slug, finalSlug))
            .limit(1);

          if (
            !existingProductWithSlug ||
            existingProductWithSlug.id === productId
          ) {
            isSlugUnique = true;
          } else {
            finalSlug = `${baseSlug}-${counter}`;
            counter++;
          }
        }
        updatePayload.slug = finalSlug;
      }
    }

    if (data.price !== undefined) updatePayload.price = data.price;
    if (data.categoryId !== undefined)
      updatePayload.categoryId = data.categoryId;
    if (data.description !== undefined)
      updatePayload.description = data.description;
    if (data.mainImage !== undefined) updatePayload.mainImage = data.mainImage;
    if (data.weight !== undefined) updatePayload.weight = data.weight;
    if (data.length !== undefined) updatePayload.length = data.length;
    if (data.width !== undefined) updatePayload.width = data.width;
    if (data.height !== undefined) updatePayload.height = data.height;

    const [updatedProduct] = await db
      .update(products)
      .set(updatePayload)
      .where(eq(products.id, productId))
      .returning();

    logger.info(
      "catalog-service",
      `Product '${updatedProduct.id}' successfully updated by user ${userId}`,
    );

    return updatedProduct;
  }

  /**
   * Удаление товара владельцем (vendor) или администратором (admin)
   */
  async deleteProduct(productId: string, userId: string, userRole: string) {
    const existingProduct = await this.getProductById(productId);

    if (userRole !== "admin" && existingProduct.vendorId !== userId) {
      logger.warn(
        "catalog-service",
        `Unauthorized product delete attempt: user ${userId} tried to delete product ${productId}`,
      );
      throw new Error("Forbidden: You can only delete your own products");
    }

    await db.delete(products).where(eq(products.id, productId));

    logger.info(
      "catalog-service",
      `Product '${productId}' successfully deleted by user ${userId}`,
    );

    await eventBus.publish("catalog", "catalog.product_deleted", {
      productId: existingProduct.id,
      vendorId: existingProduct.vendorId,
    });

    return { deletedId: productId };
  }

  /**
   * Получение списка всех товаров маркетплейса с пагинацией и фильтрацией по остаткам
   */
  async getAllProducts(options: {
    categoryId?: string;
    vendorId?: string;
    page?: number;
    limit?: number;
    onlyAvailable?: boolean;
    title?: string;
  }) {
    const page = Math.max(1, options.page || 1);
    const limit = Math.max(1, Math.min(100, options.limit || 20));
    const offset = (page - 1) * limit;
    const onlyAvailable = options.onlyAvailable ?? false;

    try {
      // 1. Динамическая сборка условий фильтрации через dsl-операторы Drizzle
      const whereConditions: any[] = [];

      if (options.vendorId) {
        whereConditions.push(eq(products.vendorId, options.vendorId));
      }

      if (options.categoryId) {
        const childCategories = await db
          .select({ id: categories.id })
          .from(categories)
          .where(eq(categories.parentId, options.categoryId));

        const targetCategoryIds = [
          options.categoryId,
          ...childCategories.map((c) => c.id),
        ];

        whereConditions.push(inArray(products.categoryId, targetCategoryIds));
      } else {
        console.log(
          "-> SKIP ACTIVE: Category filter block skipped (options.categoryId is falsy)",
        );
      }

      // ТЕКСТОВЫЙ ПОИСК ПО НАЗВАНИЮ ТОВАРА
      if (options.title && options.title.trim() !== "") {
        whereConditions.push(
          ilike(products.title, `%${options.title.trim()}%`),
        );
      }

      if (onlyAvailable) {
        whereConditions.push(gt(products.availableStock, 0));
      }

      const finalWhereClause =
        whereConditions.length > 0 ? and(...whereConditions) : undefined;

      // 2. Атомарный подсчет общего количества записей (Total Count) под заданные фильтры
      const [countResult] = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(products)
        .where(finalWhereClause);

      const total = countResult?.count || 0;

      // 3. Выборка среза данных с применением смещения и лимитов страниц
      const items = await db
        .select()
        .from(products)
        .where(finalWhereClause)
        .limit(limit)
        .offset(offset)
        .orderBy(products.createdAt);

      const totalPages = Math.ceil(total / limit);

      logger.info(
        "catalog-service",
        "Paginated product catalog slice fetched successfully",
        {
          page,
          limit,
          total,
          totalPages,
        },
      );

      return {
        items,
        meta: {
          total,
          page,
          limit,
          totalPages,
        },
      };
    } catch (error: any) {
      logger.error(
        "catalog-service",
        "Failed to retrieve paginated catalog data slice",
        {
          error: error.message,
          cause: error?.cause?.message || error?.cause || null,
          code: error?.code || error?.cause?.code || null,
        },
      );
      throw error;
    }
  }

  /**
   * Асинхронная синхронизация доступных остатков на витрине каталога.
   * Вызывается при перехвате интеграционного события склада 'inventory.stock_updated'.
   */
  async updateCachedStock(
    productId: string,
    availableStock: number,
  ): Promise<void> {
    try {
      const [updatedProduct] = await db
        .update(products)
        .set({
          availableStock: Math.max(0, availableStock),
          updatedAt: new Date(),
        })
        .where(eq(products.id, productId))
        .returning();

      if (!updatedProduct) {
        logger.warn(
          "catalog-service",
          `Stock synchronization ignored: product record with ID '${productId}' not found in catalog`,
        );
        return;
      }

      logger.info(
        "catalog-service",
        `Catalog cache stock successfully synchronized for product`,
        { productId, availableStock: updatedProduct.availableStock },
      );
    } catch (error: any) {
      logger.error(
        "catalog-service",
        `Failed to synchronize catalog cache stock level`,
        { productId, error: error.message },
      );
      throw error;
    }
  }

  /**
   * Получение детальной информации о конкретном товаре по его уникальному ID
   */
  async getProductById(productId: string) {
    try {
      const [product] = await db
        .select()
        .from(products)
        .where(eq(products.id, productId))
        .limit(1);

      if (!product) {
        logger.warn(
          "catalog-service",
          `Product retrieval failed: record with ID '${productId}' not found in database`,
        );
        throw new Error("Product not found");
      }

      return product;
    } catch (error: any) {
      logger.error(
        "catalog-service",
        `Failed to retrieve single product details from database`,
        { productId, error: error.message },
      );
      throw error;
    }
  }
}

export const catalogService = new CatalogService();
