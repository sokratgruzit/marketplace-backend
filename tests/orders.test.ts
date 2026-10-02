import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import { orders } from "../src/modules/orders/orders.schema";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

describe("🛍️ Orders Module Integration Pipeline", () => {
  let customerToken: string;
  let adminToken: string;
  let unauthorizedToken: string;

  let savedOrderId: string;

  const mockCustomerId = "00000000-0000-0000-0000-000000000040";
  const mockProductId = "00000000-0000-0000-0000-000000000401";
  const mockVendorId = "00000000-0000-0000-0000-000000000042";

  const mockAddress = {
    title: "Дом покупателя",
    postalCode: "101000",
    country: "Россия",
    region: "Московская область",
    city: "Москва",
    street: "Ленина",
    house: "1",
    flat: "10",
    formattedAddress: "г. Москва, ул. Ленина, д. 1, кв. 10",
    isDefault: true,
  };

  beforeAll(async () => {
    customerToken = jwt.sign(
      {
        id: mockCustomerId,
        email: "customer_orders@test.com",
        role: "customer",
      },
      JWT_SECRET,
    );
    adminToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000001",
        email: "admin_orders@test.com",
        role: "admin",
      },
      JWT_SECRET,
    );
    unauthorizedToken = jwt.sign(
      {
        id: "00000000-0000-0000-0000-000000000099",
        email: "fake_orders@test.com",
        role: "customer",
      },
      JWT_SECRET,
    );
  });

  // ===========================================================================
  // 1. СОЗДАНИЕ ЗАКАЗА (POST /api/orders/create)
  // ===========================================================================
  describe("📥 Order Creation Pipeline", () => {
    test("❌ Должен вернуть 400 Bad Request, если массив items пуст", async () => {
      await supertest(app)
        .post("/api/orders/create")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({
          items: [],
          shippingAddress: mockAddress,
          pickupAddress: mockAddress,
        })
        .expect(400);
    });

    test("✅ Должен успешно создать новый заказ с расчетом цены и jsonb-адресами", async () => {
      const payload = {
        items: [
          {
            productId: mockProductId,
            vendorId: mockVendorId,
            price: 50000,
            quantity: 3,
            weight: 500,
            length: 200,
            width: 150,
            height: 50,
            isFragile: false,
          },
        ],
        shippingAddress: mockAddress,
        pickupAddress: mockAddress,
      };

      const res = await supertest(app)
        .post("/api/orders/create")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(payload)
        .expect(201);

      expect(res.body).toHaveProperty("success", true);
      expect(res.body.data).toHaveProperty("id");
      expect(res.body.data.totalPrice).toBe(150000);
      expect(res.body.data.status).toBe("pending");
      expect(res.body.data.shippingAddress.city).toBe("Москва");

      savedOrderId = res.body.data.id;
    });
  });

  // ===========================================================================
  // 2. ВЫБОРКА И ДЕТАЛИЗАЦИЯ ЗАКАЗОВ (GET /api/orders / GET /api/orders/:id)
  // ===========================================================================
  describe("🔍 Order Retrieval Mechanics", () => {
    test("✅ Должен вернуть массив всех заказов текущего покупателя", async () => {
      const res = await supertest(app)
        .get("/api/orders")
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      expect(res.body).toHaveProperty("success", true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBeGreaterThanOrEqual(1); // ИСПРАВЛЕНО: Защита от грязной базы
    });

    test("✅ Должен вернуть детальную информацию по конкретному ID заказа с nested items", async () => {
      const res = await supertest(app)
        .get(`/api/orders/${savedOrderId}`)
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      expect(res.body.success).toBe(true);
      expect(res.body.data.id).toBe(savedOrderId);
      expect(Array.isArray(res.body.data.items)).toBe(true);
      expect(res.body.data.items[0].productId).toBe(mockProductId); // ИСПРАВЛЕНО: Индексация массива
    });

    test("❌ Должен вернуть 404 Not Found, если запрашивается чужой заказ", async () => {
      await supertest(app)
        .get(`/api/orders/${savedOrderId}`)
        .set("Authorization", `Bearer ${unauthorizedToken}`)
        .expect(404);
    });
  });

  // ===========================================================================
  // 3. АДМИНИСТРАТИВНОЕ УПРАВЛЕНИЕ СТАТУСАМИ (PATCH /api/orders/:id/status)
  // ===========================================================================
  describe("🎛️ Administrative Status Transformations", () => {
    test("❌ Должен вернуть 403 Forbidden, если статус пытается изменить не админ", async () => {
      await supertest(app)
        .patch(`/api/orders/${savedOrderId}/status`)
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ status: "shipped" })
        .expect(403);
    });

    test("❌ Должен вернуть 500/400 при передаче некондиционного статуса", async () => {
      await supertest(app)
        .patch(`/api/orders/${savedOrderId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "unknown_broken_status" })
        .expect(500);
    });

    test("✅ Должен успешно сменить статус заказа под учетной записью администратора", async () => {
      const res = await supertest(app)
        .patch(`/api/orders/${savedOrderId}/status`)
        .set("Authorization", `Bearer ${adminToken}`)
        .send({ status: "confirmed" })
        .expect(200);

      expect(res.body.data.status).toBe("confirmed");
    });
  });

  // ===========================================================================
  // 4. МЕХАНИЗМЫ ОТМЕНЫ (POST /api/orders/:id/cancel)
  // ===========================================================================
  describe("🛑 Order Cancellation Rules", () => {
    test("❌ Должен заблокировать отмену, если текущий статус заказа отличен от pending", async () => {
      await supertest(app)
        .post(`/api/orders/${savedOrderId}/cancel`)
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(400);
    });

    test("✅ Должен успешно отменить заказ, если он находится в статусе pending", async () => {
      const payload = {
        items: [
          {
            productId: mockProductId,
            vendorId: mockVendorId,
            price: 1000,
            quantity: 1,
            weight: 10,
            length: 10,
            width: 10,
            height: 10,
            isFragile: false,
          },
        ],
        shippingAddress: mockAddress,
        pickupAddress: mockAddress,
      };

      const newOrderRes = await supertest(app)
        .post("/api/orders/create")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(payload);

      const pendingOrderId = newOrderRes.body.data.id;

      const cancelRes = await supertest(app)
        .post(`/api/orders/${pendingOrderId}/cancel`)
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      expect(cancelRes.body.data.status).toBe("cancelled");
    });
  });
});
