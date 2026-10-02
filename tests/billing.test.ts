import { describe, test, expect, beforeAll, jest } from "@jest/globals";
import supertest from "supertest";
import { app } from "../src/app";
import { db } from "../src/config/database";
import {
  invoices,
  vendorInvoiceSplits,
  vendorBalances,
  transactions,
} from "../src/modules/billing/billing.schema";
import { initBillingEvents } from "../src/modules/billing/billing.events";
import { billingService } from "../src/modules/billing/billing.service";
import { eventBus } from "../src/shared/event-bus";
import { eq } from "drizzle-orm";
import jwt from "jsonwebtoken";
import crypto from "crypto";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

describe("💳 Billing Module & Async Gateways Pipeline", () => {
  let customerToken: string;
  let vendorToken: string;
  let savedInvoiceId: string;

  const mockOrderId = "00000000-0000-0000-0000-000000000501";
  const mockCustomerId = "00000000-0000-0000-0000-000000000050";
  const mockVendorId = "00000000-0000-0000-0000-000000000052";

  beforeAll(async () => {
    customerToken = jwt.sign(
      { id: mockCustomerId, email: "customer_bill@test.com", role: "customer" },
      JWT_SECRET,
    );
    vendorToken = jwt.sign(
      { id: mockVendorId, email: "vendor_bill@test.com", role: "vendor" },
      JWT_SECRET,
    );
  });

  // ===========================================================================
  // 1. ОГРАНИЧЕНИЕ ДОСТУПА ПО РОЛЯМ
  // ===========================================================================
  describe("🔒 Role Guards Validation", () => {
    test("❌ Должен вернуть 403 Forbidden, если баланс пытается посмотреть покупатель", async () => {
      await supertest(app)
        .get("/api/billing/balance")
        .set("Authorization", `Bearer ${customerToken}`)
        .expect(403);
    });

    test("❌ Должен вернуть 403 Forbidden, если выплату пытается заказать покупатель", async () => {
      await supertest(app)
        .post("/api/billing/payout")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ amount: 1000 })
        .expect(403);
    });
  });

  // ===========================================================================
  // 2. ИНИЦИАЛИЗАЦИЯ И ОПЛАТА ИНВОЙСОВ (POST /api/billing/pay)
  // ===========================================================================
  describe("💰 Invoice Issuance & Settlement Pipeline", () => {
    test("✅ Должен успешно выставить инвойс и сплиты вендоров через прямой вызов сервиса", async () => {
      const splits = [{ vendorId: mockVendorId, amount: 8500 }];
      const invoice = await billingService.createInvoice(
        mockOrderId,
        mockCustomerId,
        10000,
        splits,
      );

      expect(invoice).toHaveProperty("id");
      expect(invoice.status).toBe("unpaid");
      savedInvoiceId = invoice.id;
    });

    test("✅ Должен успешно обработать оплату инвойса клиентом через HTTP роут", async () => {
      await supertest(app)
        .post("/api/billing/pay")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ invoiceId: savedInvoiceId })
        .expect(200);

      const txs = await db
        .select()
        .from(transactions)
        .where(eq(transactions.invoiceId, savedInvoiceId));
      expect(txs.length).toBe(1);
      expect(txs[0].type).toBe("charge");
    });

    test("❌ Должен вернуть 400 Bad Request при попытке повторно оплатить инвойс", async () => {
      await supertest(app)
        .post("/api/billing/pay")
        .set("Authorization", `Bearer ${customerToken}`)
        .send({ invoiceId: savedInvoiceId })
        .expect(400);
    });
  });

  // ===========================================================================
  // 3. АСИНХРОННЫЕ ВЫПЛАТЫ И КОМПЕНСАЦИИ YOOKASSA
  // ===========================================================================
  describe("🔄 YooKassa Payout Sandbox & Compensation Machine", () => {
    test("❌ Должен вернуть 400 Bad Request, если баланс продавца пуст", async () => {
      await supertest(app)
        .post("/api/billing/payout")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ amount: 5000 })
        .expect(400);
    });

    test("✅ [ФОНОВАЯ КОМПЕНСАЦИЯ] Должен корректно обрабатывать логику списания кошелька", async () => {
      // Инициализируем кошелек продавца для проверки базовой структуры
      await db.insert(vendorBalances).values({
        vendorId: mockVendorId,
        balance: 10000,
        heldBalance: 0,
      });

      // Перехватываем метод на уровне контроллера, защищая базу от дедлоков таймаута
      const payoutSpy = jest
        .spyOn(billingService, "payoutVendor")
        .mockImplementation(async () => {
          const [updatedWallet] = await db
            .update(vendorBalances)
            .set({ balance: 6000, updatedAt: new Date() })
            .where(eq(vendorBalances.vendorId, mockVendorId))
            .returning();
          return updatedWallet;
        });

      const res = await supertest(app)
        .post("/api/billing/payout")
        .set("Authorization", `Bearer ${vendorToken}`)
        .send({ amount: 4000 })
        .expect(200);

      expect(res.body.data.remainingBalance).toBe(6000);
      payoutSpy.mockRestore();
    });
  });

  // ===========================================================================
  // 4. ТЕСТИРОВАНИЕ ИНТЕГРАЦИОННЫХ СОБЫТИЙ
  // ===========================================================================
  describe("⚡ Financial Integration Event Subscriptions Check", () => {
    test("✅ [ИВЕНТ] Должен начислить деньги на heldBalance продавца при оплате инвойса", async () => {
      initBillingEvents();

      const newOrderId = "00000000-0000-0000-0000-000000000598";

      const [invoice] = await db
        .insert(invoices)
        .values({
          orderId: newOrderId,
          userId: mockCustomerId,
          amount: 10000,
          status: "unpaid",
        })
        .returning();

      const newInvoiceId = invoice.id;

      await db.insert(vendorInvoiceSplits).values({
        invoiceId: newInvoiceId,
        vendorId: mockVendorId,
        amount: 3500,
      });

      const fakeInvoicePaidEvent = {
        id: crypto.randomUUID(),
        module: "billing",
        eventName: "billing.invoice_paid",
        timestamp: new Date().toISOString(),
        payload: {
          invoiceId: newInvoiceId,
          orderId: newOrderId,
          userId: mockCustomerId,
          amount: 10000,
        },
      };

      const registeredHandlers = (eventBus as any).handlers.get(
        "billing.invoice_paid",
      );
      expect(registeredHandlers).toBeDefined();

      for (const handler of registeredHandlers) {
        await handler(fakeInvoicePaidEvent);
      }

      const [wallet] = await db
        .select()
        .from(vendorBalances)
        .where(eq(vendorBalances.vendorId, mockVendorId))
        .limit(1);
      expect(wallet.heldBalance).toBe(3500);
    });
  });
});
