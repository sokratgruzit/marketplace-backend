import { eq } from "drizzle-orm";
import { db } from "../../config/database";
import { categories, products } from "./catalog.schema";
import { logger } from "../../shared/logger";
import { eventBus } from "../../shared/event-bus";
import { slugify } from "../../shared/utils/slugify"; // <-- Наш чистый импорт из утилит

export class CatalogService {
  /**
   * Создание новой динамической категории (Доступно только Admin)
   */
  async createCategory(
    name: string,
    parentId: string | null = null,
    description: string | null = null, // <-- Добавляем описание аргументом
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
        slug: finalSlug, // <-- Сохраняем сгенерированный слаг
        description, // <-- Сохраняем описание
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
    // ДОБАВЛЯЕМ ОБЯЗАТЕЛЬНЫЕ ГАБАРИТЫ ТОВАРА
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
        price, // Цена должна приходить в копейках/центах (integer)
        categoryId,
        description,
        mainImage,
        slug: finalSlug, // <-- Сохраняем сгенерированный слаг товара
        weight, // <-- Физические параметры для Яндекса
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
   * Получение списка всех товаров маркетплейса (с фильтрацией по категории, если передана)
   */
  async getAllProducts(categoryId?: string) {
    if (categoryId) {
      return db
        .select()
        .from(products)
        .where(eq(products.categoryId, categoryId));
    }
    return db.select().from(products);
  }
}

export const catalogService = new CatalogService();
