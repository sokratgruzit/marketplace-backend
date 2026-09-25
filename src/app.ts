import "dotenv/config";
import "./modules/saga/saga.worker";
import express, { Request, Response } from "express";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { db } from "./config/database";
import { logger } from "./shared/logger";
import { usersRouter } from "./modules/users/users.router";
import { catalogRouter } from "./modules/catalog/catalog.router";
import { cartRouter } from "./modules/cart/cart.router";
import { inventoryRouter } from "./modules/inventory/inventory.router";
import { ordersRouter } from "./modules/orders/orders.router";
import { billingRouter } from "./modules/billing/billing.router";
import { notificationsRouter } from "./modules/notifications/notifications.router";
import { storageRouter } from "./shared/adapters/storage/storage.router";

import { initCartEvents } from "./modules/cart/cart.events";
import { initNotificationsEvents } from "./modules/notifications/notifications.events";
import { initGlobalEventHandlers } from "./shared/event-handlers"; // Наш глобальный асинхронный координатор Redis

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

// 1. Инициализация независимых фоновых слушателей (Sink Domains)
initCartEvents();
initNotificationsEvents();

// 2. Инициализация центрального асинхронного координатора Саги и системных команд модулей через Redis
initGlobalEventHandlers();

app.use("/api/users", usersRouter);
app.use("/api/catalog", catalogRouter);
app.use("/api/cart", cartRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/billing", billingRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/storage", storageRouter);

// 1. Стандартный Health Check [ROUTE 25]
app.get("/health", (req: Request, res: Response) => {
  res.json({
    status: "OK",
    timestamp: new Date().toISOString(),
    service: "marketplace-monolith",
  });
});

// 2. Выделенный роут для ручного запуска миграций через HTTP [ROUTE 26]
app.post(
  "/admin/migrate",
  async (req: Request, res: Response): Promise<any> => {
    // Получаем секретный токен из заголовка запроса (защита)
    const adminSecret = req.headers["x-admin-secret"];
    const expectedSecret = process.env.ADMIN_SECRET;

    if (!expectedSecret || adminSecret !== expectedSecret) {
      logger.warn("server", "Unauthorized migration attempt blocked");
      return res
        .status(401)
        .json({ error: "Unauthorized: Invalid admin secret key" });
    }

    try {
      logger.info(
        "server",
        "Manual migration trigger received via HTTP endpoint...",
      );

      // Запускаем накат SQL-файлов
      await migrate(db, { migrationsFolder: "./drizzle" });

      logger.info("server", "HTTP migrations successfully applied");
      res.json({
        success: true,
        message: "All migrations successfully applied",
      });
    } catch (error: any) {
      logger.error("server", "HTTP migration execution failed", {
        error: error.message,
      });
      res
        .status(500)
        .json({ error: "Migration failed", details: error.message });
    }
  },
);

// 3. Чистый, мгновенный старт сервера без задержек на базу данных
app.listen(PORT, () => {
  logger.info(
    "server",
    `Monolith successfully started on http://localhost:${PORT}`,
  );
});
