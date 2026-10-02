import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import { products } from "../src/modules/catalog/catalog.schema";
import { catalogService } from "../src/modules/catalog/catalog.service";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

describe("📦 Catalog Module Integration Pipeline", () => {
  let adminToken: string;
  let vendorToken: string;
  let customerToken: string;

  let rootCategoryId: string;
  let savedProductId: string;

  beforeAll(async () => {
    // Генерируем легитимные JWT-токены с разными ролями для проверки прав доступа
    adminToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000001",
        email: "admin@test.com",
        role: "admin",
      },
      JWT_SECRET,
    );
    vendorToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000002",
        email: "vendor@test.com",
        role: "vendor",
      },
      JWT_SECRET,
    );
    customerToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000003",
        email: "customer@test.com",
        role: "customer",
      },
      JWT_SECRET,
    );
  });

  // ===========================================================================
  // 1. УПРАВЛЕНИЕ КАТЕГОРИЯМИ (POST /api/catalog/categories)
  // ===========================================================================
  describe("📂 Categories Management Pipeline", () => {
    test("❌ Должен вернуть 403 Forbidden, если категорию пытается создать не админ", async () => {
      await supertest(app)
        .post("/api/catalog/categories")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ name: "Электроника" })
        .expect(403);
    });

    test("✅ Должен успешно создать корневую категорию под учеткой админа", async () => {
      const res = await supertest(app)
        .post("/api/catalog/categories")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ name: "Электроника", description: "Гаджеты и девайсы" })
        .expect(201);

      expect(res.body).toHaveProperty("id");
      expect(res.body.name).toBe("Электроника");
      expect(res.body.slug).toBe("elektronika");
      rootCategoryId = res.body.id;
    });

    test("✅ Должен успешно создать дочернюю категорию, проверив parentId", async () => {
      const res = await supertest(app)
        .post("/api/catalog/categories")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ name: "Смартфоны", parentId: rootCategoryId })
        .expect(201);

      expect(res.body.parentId).toBe(rootCategoryId);
      expect(res.body.slug).toBe("smartfony");
    });

    test("❌ Должен вернуть 400, если категория с таким именем уже существует", async () => {
      await supertest(app)
        .post("/api/catalog/categories")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ name: "Электроника" })
        .expect(400);
    });

    test("❌ Должен вернуть 400, если указан несуществующий parentId", async () => {
      await supertest(app)
        .post("/api/catalog/categories")
        .set("Authorization", `Bearer ${adminToken}`)
        .send({
          name: "Ноутбуки",
          parentId: "00000000-0000-0000-0000-000000000999",
        })
        .expect(400);
    });
  });

  // ===========================================================================
  // 2. УПРАВЛЕНИЕ ТОВАРАМИ (POST /api/catalog/products)
  // ===========================================================================
  describe("🛠️ Products Management Pipeline", () => {
    const validProduct = {
      title: "iPhone 15 Pro Max",
      price: 14990000, // В копейках/центах
      categoryId: null as string | null,
      description: "Флагманский смартфон",
      weight: 221,
      length: 160,
      width: 77,
      height: 8,
    };

    test("❌ Должен вернуть 403 Forbidden, если товар пытается создать не вендор", async () => {
      await supertest(app)
        .post("/api/catalog/products")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(validProduct)
        .expect(403);
    });

    test("✅ Должен успешно создать товар под учеткой вендора со всеми логистическими полями", async () => {
      validProduct.categoryId = rootCategoryId;

      const res = await supertest(app)
        .post("/api/catalog/products")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send(validProduct)
        .expect(201);

      expect(res.body).toHaveProperty("id");
      expect(res.body.title).toBe(validProduct.title);
      expect(res.body.price).toBe(validProduct.price);
      expect(res.body.weight).toBe(221);
      expect(res.body.slug).toBe("iphone-15-pro-max");

      savedProductId = res.body.id;
    });

    test("✅ Должен генерировать инкрементальный slug при совпадении названия товара", async () => {
      const res = await supertest(app)
        .post("/api/catalog/products")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send(validProduct)
        .expect(201);

      expect(res.body.slug).toBe("iphone-15-pro-max-1");
    });

    test("❌ Должен вернуть 400, downgrade если цена не является целым положительным числом", async () => {
      await supertest(app)
        .post("/api/catalog/products")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ title: "Кривой товар", price: -500 })
        .expect(400);

      await supertest(app)
        .post("/api/catalog/products")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ title: "Кривой товар", price: 99.99 })
        .expect(400);
    });
  });

  // ===========================================================================
  // 3. ВИТРИНА И СИНХРОНИЗАЦИЯ (GET /api/catalog/products & Сток)
  // ===========================================================================
  describe("🏪 Storefront Paginated View & Stock Sync Checks", () => {
    test("✅ Должен вернуть список товаров с корректной мета-структурой пагинации", async () => {
      const res = await supertest(app)
        .get("/api/catalog/products")
        .query({ page: 1, limit: 10 })
        .expect(200);

      expect(res.body).toHaveProperty("success", true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.meta.total).toBe(2);
      expect(res.body.meta.totalPages).toBe(1);
    });

    test("✅ Должен отфильтровать пустые остатки при флаге onlyAvailable", async () => {
      const res = await supertest(app)
        .get("/api/catalog/products")
        .query({ onlyAvailable: "true" })
        .expect(200);

      expect(res.body.data.length).toBe(0); // По умолчанию доступный остаток 0
    });

    test("✅ [СИНХРОНИЗАЦИЯ СКЛАДА] Метод updateCachedStock должен обновить витрину и захеджировать минус", async () => {
      // Имитируем падение ивента со склада: принудительно синхронизируем остаток
      await catalogService.updateCachedStock(savedProductId, 50);

      // Проверяем изменение через базу данных Drizzle
      const [updatedProduct] = await db
        .select()
        .from(products)
        .where(eq(products.id, savedProductId))
        .limit(1);

      expect(updatedProduct.availableStock).toBe(50);

      // Проверяем защиту от отрицательного остатка склада
      await catalogService.updateCachedStock(savedProductId, -10);

      const [hedgedProduct] = await db
        .select()
        .from(products)
        .where(eq(products.id, savedProductId))
        .limit(1);

      expect(hedgedProduct.availableStock).toBe(0); // Меньше нуля кэш упасть не должен!
    });
  });
});
