import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import { inventories } from "../src/modules/inventory/inventory.schema";
import { initInventoryEvents } from "../src/modules/inventory/inventory.events";
import { inventoryService } from "../src/modules/inventory/inventory.service";
import { eventBus } from "../src/shared/event-bus";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

describe("🏭 Inventory Module & Stock Lifecycle Pipeline", () => {
  let vendorToken: string;
  let customerToken: string;

  const mockProductId = "00000000-0000-0000-0000-000000000301";
  const fakeProductId = "00000000-0000-0000-0000-000000000399";

  beforeAll(async () => {
    // Генерируем легитимные сессии
    vendorToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000021",
        email: "vendor_stock@test.com",
        role: "vendor",
      },
      JWT_SECRET,
    );
    customerToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000022",
        email: "customer_stock@test.com",
        role: "customer",
      },
      JWT_SECRET,
    );
  });

  // ===========================================================================
  // 1. ПУБЛИЧНЫЙ ПРОСМОТР ОСТАТКОВ (GET /api/inventory/product/:productId)
  // ===========================================================================
  describe("🔓 Public Stock Inspection", () => {
    test("❌ Должен вернуть 404 Not Found, если товара нет в реестре склада", async () => {
      const res = await supertest(app)
        .get(`/api/inventory/product/${fakeProductId}`)
        .expect(404);

      expect(res.body).toHaveProperty(
        "error",
        `Inventory record not found for product ID: ${fakeProductId}`,
      );
    });
  });

  // ===========================================================================
  // 2. ОТНОСИТЕЛЬНОЕ ПОПОЛНЕНИЕ (POST /api/inventory/replenish)
  // ===========================================================================
  describe("📥 Relative Stock Replenishment Pipeline", () => {
    test("❌ Должен вернуть 403 Forbidden, если пополнить склад пытается обычный покупатель", async () => {
      await supertest(app)
        .post("/api/inventory/replenish")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ productId: mockProductId, amount: 100 })
        .expect(403);
    });

    test("❌ Должен вернуть 400 Bad Request, если передано некорректное количество товара", async () => {
      await supertest(app)
        .post("/api/inventory/replenish")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId, amount: -5 })
        .expect(400);
    });

    test("✅ Должен успешно инициализировать строку инвентаря и пополнить сток при первом запросе", async () => {
      const res = await supertest(app)
        .post("/api/inventory/replenish")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId, amount: 150 })
        .expect(200);

      expect(res.body).toHaveProperty("success", true);
      expect(res.body.data.stock).toBe(150);
      expect(res.body.data.available).toBe(150);
      expect(res.body.data.reserved).toBe(0);
    });

    test("✅ Должен корректно суммировать количество при повторном пополнении остатков", async () => {
      const res = await supertest(app)
        .post("/api/inventory/replenish")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId, amount: 50 })
        .expect(200);

      expect(res.body.data.stock).toBe(200); // 150 + 50 = 200
    });
  });

  // ===========================================================================
  // 3. АБСОЛЮТНАЯ КОРРЕКТИРОВКА И ИНВАРИАНТЫ (PATCH /api/inventory/adjust)
  // ===========================================================================
  describe("🎛️ Absolute Stock Audit Adjustment & Invariants", () => {
    test("✅ Должен жестко перезаписать абсолютное количество товара на аудите", async () => {
      const res = await supertest(app)
        .patch("/api/inventory/adjust")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId, exactAmount: 30 })
        .expect(200);

      expect(res.body.data.stock).toBe(30);
      expect(res.body.data.available).toBe(30);
    });

    test("❌ [ИНВАРИАНТ] Должен заблокировать сброс стока, если exactAmount падает ниже текущих резервов", async () => {
      // 1. Симулируем в базе наличие активных броней клиентов, напрямую вызвав метод резервирования сервиса
      await inventoryService.reserveStock(mockProductId, 10);

      // Проверяем промежуточное состояние
      const checkRes = await supertest(app).get(
        `/api/inventory/product/${mockProductId}`,
      );
      expect(checkRes.body.data.reserved).toBe(10);
      expect(checkRes.body.data.available).toBe(20);

      // 2. Пытаемся принудительно выставить общий сток в 5 штук (при резерве в 10 штук)
      const res = await supertest(app)
        .patch("/api/inventory/adjust")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId, exactAmount: 5 })
        .expect(400);

      expect(res.body).toHaveProperty(
        "error",
        `Cannot set stock to 5 because 10 items are currently reserved by customers`,
      );
    });
  });

  // ===========================================================================
  // 4. ТЕСТИРОВАНИЕ ИНТЕГРАЦИОННЫХ СОБЫТИЙ (product_created -> initializeProductStock)
  // ===========================================================================
  describe("⚡ Catalog Integration Event Subscriptions Check", () => {
    test("✅ [ИВЕНТ] Должен автоматически создать пустую ячейку на складе при создании нового товара", async () => {
      // 1. Вручную вешаем подписки модуля склада на глобальный EventBus
      initInventoryEvents();

      const newProductId = "00000000-0000-0000-0000-000000000302";

      // 2. Формируем фейковое событие о создании товара в модуле каталога
      const fakeProductCreatedEvent = {
        id: crypto.randomUUID(),
        module: "catalog",
        eventName: "catalog.product_created",
        timestamp: new Date().toISOString(),
        payload: {
          productId: newProductId,
          vendorId: "00000000-0000-0000-0000-000000000021",
          title: "Sony PlayStation 5",
          price: 49900,
        },
      };

      // 3. Извлекаем подписчик и пинаем его напрямую
      const registeredHandlers = (eventBus as any).handlers.get(
        "catalog.product_created",
      );
      expect(registeredHandlers).toBeDefined();

      for (const handler of registeredHandlers) {
        await handler(fakeProductCreatedEvent);
      }

      // 4. Проверяем финальное состояние базы: строка обязана атомарно создаться со стартовыми нулями
      const [stockRecord] = await db
        .select()
        .from(inventories)
        .where(eq(inventories.productId, newProductId))
        .limit(1);

      expect(stockRecord).toBeDefined();
      expect(stockRecord.stock).toBe(0);
      expect(stockRecord.reserved).toBe(0);
    });
  });
});
