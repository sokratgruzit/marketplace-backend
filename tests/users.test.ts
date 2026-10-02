import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import { userAddresses } from "../src/modules/users/users.schema";
import { eq } from "drizzle-orm";

describe("👤 Users & Auth Middleware E2E Pipeline", () => {
  const mockVendor = {
    email: "test_vendor_saga@example.com",
    password: "Password123!",
    name: "Heavy Metal Shop",
    role: "vendor",
  };

  const mockCustomer = {
    email: "test_customer_saga@example.com",
    password: "Password123!",
    name: "John Doe",
    role: "customer",
  };

  let vendorToken: string;
  let customerToken: string;
  let savedAddressId: string;

  // ===========================================================================
  // 1. ТЕСТЫ РЕГИСТРАЦИИ (POST /api/users/register)
  // ===========================================================================
  describe("👉 [ROUTE 01] POST /api/users/register", () => {
    test("✅ Должен успешно зарегистрировать нового вендора с уникальным слагом", async () => {
      const res = await supertest(app)
        .post("/api/users/register")
        .send(mockVendor)
        .expect(201);

      expect(res.body).toHaveProperty("id");
      expect(res.body.email).toBe(mockVendor.email);
      expect(res.body.role).toBe("vendor");
      expect(res.body.slug).toBe("heavy-metal-shop");
    });

    test("✅ Должен генерировать инкрементальный slug, если имя полностью совпадает", async () => {
      const duplicateNameUser = {
        email: "another_vendor_saga@example.com",
        password: "Password123!",
        name: "Heavy Metal Shop",
        role: "vendor",
      };

      const res = await supertest(app)
        .post("/api/users/register")
        .send(duplicateNameUser)
        .expect(201);

      expect(res.body.slug).toBe("heavy-metal-shop-1");
    });

    test("❌ Должен падать с кодом 400 при попытке зарегистрировать дубликат email", async () => {
      await supertest(app)
        .post("/api/users/register")
        .send(mockVendor)
        .expect(400);
    });

    test("❌ Должен возвращать 400, если не переданы обязательные поля", async () => {
      const res = await supertest(app)
        .post("/api/users/register")
        .send({ email: "incomplete@example.com" })
        .expect(400);

      expect(res.body).toHaveProperty(
        "error",
        "Missing required fields: email, password, name",
      );
    });
  });

  // ===========================================================================
  // 2. ТЕСТЫ АВТОРИЗАЦИИ (POST /api/users/login)
  // ===========================================================================
  describe("👉 [ROUTE 02] POST /api/users/login", () => {
    test("✅ Должен авторизовать пользователя и выдать валидный JWT-токен", async () => {
      await supertest(app).post("/api/users/register").send(mockCustomer);

      const resVendor = await supertest(app)
        .post("/api/users/login")
        .send({ email: mockVendor.email, password: mockVendor.password })
        .expect(200);

      expect(resVendor.body).toHaveProperty("token");
      vendorToken = resVendor.body.token;

      const resCustomer = await supertest(app)
        .post("/api/users/login")
        .send({ email: mockCustomer.email, password: mockCustomer.password })
        .expect(200);

      customerToken = resCustomer.body.token;
    });

    test("❌ Должен возвращать 401 при неверном пароле", async () => {
      await supertest(app)
        .post("/api/users/login")
        .send({ email: mockVendor.email, password: "WrongPassword!!!" })
        .expect(401);
    });

    test("❌ Должен возвращать 400, если email или password пропущены", async () => {
      await supertest(app)
        .post("/api/users/login")
        .send({ email: mockVendor.email })
        .expect(400);
    });
  });

  // ===========================================================================
  // 3. ТЕСТЫ МИДЛВАРИ БЕЗОПАСНОСТИ (JWT Валидация)
  // ===========================================================================
  describe("🔒 Security Layer - auth.middleware.ts", () => {
    test("❌ Должен возвращать 401 Unauthorized, если заголовок Authorization отсутствует", async () => {
      const res = await supertest(app).get("/api/users/addresses").expect(401);

      expect(res.body).toHaveProperty("error", "Access denied: Unauthorized");
    });

    test("❌ Должен возвращать 401 Unauthorized, если префикс Bearer отсутствует", async () => {
      await supertest(app)
        .get("/api/users/addresses")
        .set("Authorization", "NotBearer string_token")
        .expect(401);
    });

    test("❌ Должен возвращать 403 Forbidden, если передан испорченный токен", async () => {
      const res = await supertest(app)
        .get("/api/users/addresses")
        .set("Authorization", "Bearer fake_corrupted_token")
        .expect(403);

      expect(res.body).toHaveProperty(
        "error",
        "Forbidden: Invalid or expired token",
      );
    });
  });

  // ===========================================================================
  // 4. ТЕСТЫ АДРЕСНОЙ КНИГИ И ТРАНЗАКЦИЙ (GET/POST/DELETE /api/users/addresses)
  // ===========================================================================
  describe("📦 Address Book & Transaction Isolation Checks", () => {
    const mockAddress1 = {
      title: "Дом",
      postalCode: "101000",
      region: "Московская область",
      city: "Москва",
      street: "Тверская",
      house: "10",
      isDefault: true,
    };

    const mockAddress2 = {
      title: "Работа",
      postalCode: "190000",
      region: "Ленинградская область",
      city: "Санкт-Петербург",
      street: "Невский проспект",
      house: "25",
      isDefault: true,
    };

    test("✅ Должен успешно сохранить первый адрес и выставить флаг isDefault", async () => {
      const res = await supertest(app)
        .post("/api/users/addresses")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(mockAddress1)
        .expect(201);

      expect(res.body).toHaveProperty("success", true);
      expect(res.body.data).toHaveProperty("id");
      expect(res.body.data.isDefault).toBe(true);
      savedAddressId = res.body.data.id;
    });

    test("✅ [ТРАНЗАКЦИЯ] Должен атомарно сбросить флаг isDefault у старого адреса при создании нового дефолтного", async () => {
      await supertest(app)
        .post("/api/users/addresses")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(mockAddress2)
        .expect(201);

      const [firstAddress] = await db
        .select()
        .from(userAddresses)
        .where(eq(userAddresses.id, savedAddressId))
        .limit(1);

      expect(firstAddress.isDefault).toBe(false);
    });

    test("✅ Должен возвращать список всех адресов текущего пользователя", async () => {
      const res = await supertest(app)
        .get("/api/users/addresses")
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);

      expect(res.body).toHaveProperty("success", true);
      expect(Array.isArray(res.body.data)).toBe(true);
      expect(res.body.data.length).toBe(2);
    });

    test("❌ Должен запретить удаление чужого адреса и возвращать 400", async () => {
      await supertest(app)
        .delete(`/api/users/addresses/${savedAddressId}`)
        .set("Authorization", `Bearer ${vendorToken}`)
        .expect(400);
    });

    test("✅ Должен позволить владельцу успешно удалить свой адрес", async () => {
      await supertest(app)
        .delete(`/api/users/addresses/${savedAddressId}`)
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(200);
    });
  });

  // ===========================================================================
  // 5. ТЕСТЫ PUSH-ТОКЕНОВ УСТРОЙСТВ (POST /api/users/device-tokens)
  // ===========================================================================
  describe("📱 Device Push Tokens Registry Checks", () => {
    const validToken = {
      token: "fcm_token_device_hash_1234567890",
      os: "android",
    };

    test("✅ Должен привязать новый push-токен девайса к сессии", async () => {
      const res = await supertest(app)
        .post("/api/users/device-tokens")
        .set("Authorization", `Bearer ${customerToken}`)
        .send(validToken)
        .expect(201);

      expect(res.body).toHaveProperty("success", true);
      expect(res.body.data).toHaveProperty("id");
      expect(res.body.data.os).toBe("android");
    });

    test("❌ Должен падать с кодом 400, если передан неподдерживаемый тип ОС", async () => {
      await supertest(app)
        .post("/api/users/device-tokens")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ token: "token123", os: "windows_phone" })
        .expect(400);
    });
  });
});
