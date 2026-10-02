import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import { cartItems } from "../src/modules/cart/cart.schema";
import { initCartEvents } from "../src/modules/cart/cart.events";
import { eventBus } from "../src/shared/event-bus";
import { eq, and } from "drizzle-orm";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

describe("🛒 Cart Module & Integration Events Pipeline", () => {
  let customerToken: string;
  let vendorToken: string;

  const mockCustomerId = "00000000-0000-0000-0000-000000000010";
  const mockProductId1 = "00000000-0000-0000-0000-000000000201";
  const mockProductId2 = "00000000-0000-0000-0000-000000000202";

  beforeAll(async () => {
    // Формируем легитимные сессии
    customerToken = jwt.sign(
      { id: mockCustomerId, email: "customer_cart@test.com", role: "customer" },
      JWT_SECRET,
    );
    vendorToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000011",
        email: "vendor_cart@test.com",
        role: "vendor",
      },
      JWT_SECRET,
    );
  });

  // ===========================================================================
  // 1. ОГРАНИЧЕНИЕ ДОСТУПА ПО РОЛЯМ (POST /api/cart/items)
  // ===========================================================================
  describe("🔒 Role Guards Validation", () => {
    test("❌ Должен вернуть 403 Forbidden, если в корзину пытается добавить не покупатель", async () => {
      await supertest(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ productId: mockProductId1, quantity: 2 })
        .expect(403);
    });

    test("❌ Должен вернуть 400 Bad Request, если productId пропущен", async () => {
      await supertest(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ quantity: 1 })
        .expect(400);
    });
  });

  // ===========================================================================
  // 2. УПРАВЛЕНИЕ СОДЕРЖИМЫМ (CRUD)
  // ===========================================================================
  describe("🛍️ Cart Items Manipulation Loop", () => {
    test("✅ Должен успешно создать новую запись в корзине при первом добавлении товара", async () => {
      const res = await supertest(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ productId: mockProductId1, quantity: 2 })
        .expect(201);

      expect(res.body).toHaveProperty("id");
      expect(res.body.productId).toBe(mockProductId1);
      expect(res.body.quantity).toBe(2);
    });

    test("✅ Должен атомарно увеличить количество товара при повторном добавлении той же позиции", async () => {
      const res = await supertest(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ productId: mockProductId1, quantity: 3 })
        .expect(201);

      expect(res.body.quantity).toBe(5); // 2 + 3 = 5
    });

    test("✅ Должен вернуть плоский список всех активных элементов корзины покупателя", async () => {
      // Добавляем второй продукт для массовости выборки
      await supertest(app)
        .post("/api/cart/items")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ productId: mockProductId2, quantity: 1 });

      const res = await supertest(app)
        .get("/api/cart")
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      expect(Array.isArray(res.body)).toBe(true);
      expect(res.body.length).toBe(2);
    });

    test("✅ Должен успешно вырезать продукт из корзины по его productId", async () => {
      await supertest(app)
        .delete(`/api/cart/items/${mockProductId2}`)
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      const res = await supertest(app)
        .get("/api/cart")
        .set("Authorization", `Bearer ${customerToken}`);

      expect(res.body.length).toBe(1);
      expect(res.body[0].productId).toBe(mockProductId1);
    });
  });

  // ===========================================================================
  // 3. ТЕСТИРОВАНИЕ ИНТЕГРАЦИОННЫХ СОБЫТИЙ (order.created -> clearCart)
  // ===========================================================================
  describe("⚡ Integration Event Subscriptions Check", () => {
    test("✅ [ИВЕНТ] Должен очистить корзину до нуля при публикации события создания заказа", async () => {
      // 1. Вручную регистрируем подписку корзины на глобальную шину событий
      initCartEvents();

      // 2. Убеждаемся прямо через базу, что у пользователя сейчас лежит 1 товар в корзине
      const preCheck = await db
        .select()
        .from(cartItems)
        .where(eq(cartItems.userId, mockCustomerId));
      expect(preCheck.length).toBe(1);

      // 3. Формируем фейковое событие о том, что заказ оформлен
      const fakeOrderCreatedEvent = {
        id: crypto.randomUUID(),
        module: "orders",
        eventName: "order.created",
        timestamp: new Date().toISOString(),
        payload: {
          userId: mockCustomerId,
          orderId: "00000000-0000-0000-0000-000000000999",
        },
      };

      // 4. Напрямую пинаем шину событий, передавая обработчику наш фейковый таск
      const registeredHandlers = (eventBus as any).handlers.get(
        "order.created",
      );
      expect(registeredHandlers).toBeDefined();

      // Вызываем асинхронный подписчик корзины напрямую
      for (const handler of registeredHandlers) {
        await handler(fakeOrderCreatedEvent);
      }

      // 5. Проверяем финальный стейт базы: корзина обязана стать пустой!
      const postCheck = await db
        .select()
        .from(cartItems)
        .where(eq(cartItems.userId, mockCustomerId));
      expect(postCheck.length).toBe(0);
    });
  });
});
