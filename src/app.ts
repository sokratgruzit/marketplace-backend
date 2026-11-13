import express, { Request, Response } from "express";
import cors from "cors";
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
import { disputesRouter } from "./modules/disputes/disputes.router";
import { monitoringRouter } from "./modules/monitoring/monitoring.router";

import { initCartEvents } from "./modules/cart/cart.events";
import { initNotificationsEvents } from "./modules/notifications/notifications.events";
import { initGlobalEventHandlers } from "./shared/event-handlers";

const app = express();

const allowedOrigins = [
  "http://127.0.0.1:5000",
  "http://localhost:5000",
  ...(process.env.FRONTEND_URL
    ? process.env.FRONTEND_URL.split(",").map((url) => url.trim())
    : []),
];

app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "x-admin-secret"],
    credentials: true,
  }),
);

app.use(express.json());

// АКТИВИРУЕМ ТЯЖЕЛЫЕ ФОНОВЫЕ ШИНЫ СОБЫТИЙ ТОЛЬКО В ПРОДАКШЕНЕ И ДЕВЕЛОПМЕНТЕ
// В тестах мы будем вызывать их изолированно для исключения утечек сокетов
if (process.env.NODE_ENV !== "test") {
  initCartEvents();
  initNotificationsEvents();
  initGlobalEventHandlers();
}

app.use("/api/users", usersRouter);
app.use("/api/catalog", catalogRouter);
app.use("/api/cart", cartRouter);
app.use("/api/orders", ordersRouter);
app.use("/api/inventory", inventoryRouter);
app.use("/api/billing", billingRouter);
app.use("/api/notifications", notificationsRouter);
app.use("/api/storage", storageRouter);
app.use("/api/disputes", disputesRouter);
app.use("/api/monitoring", monitoringRouter);

app.get("/health", (req: Request, res: Response) => {
  res.json({
    status: "OK",
    timestamp: new Date().toISOString(),
    service: "marketplace-monolith",
  });
});

app.post(
  "/admin/migrate",
  async (req: Request, res: Response): Promise<any> => {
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

export { app };
