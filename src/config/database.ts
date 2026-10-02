import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { logger } from "../shared/logger";

import * as usersSchema from "../modules/users/users.schema";
import * as catalogSchema from "../modules/catalog/catalog.schema";
import * as cartSchema from "../modules/cart/cart.schema";
import * as ordersSchema from "../modules/orders/orders.schema";
import * as inventorySchema from "../modules/inventory/inventory.schema";
import * as billingSchema from "../modules/billing/billing.schema";
import * as notificationsSchema from "../modules/notifications/notifications.schema";
import * as sharedSchema from "../shared/outbox.schema";
import * as sagaSchema from "../modules/saga/saga.schema";

// Забираем URL пулера для работы самого приложения
const connectionString = process.env.DATABASE_URL_APP;

if (!connectionString) {
  logger.error(
    "database",
    "DATABASE_URL_APP environment variable is not defined in .env!",
  );
  process.exit(1);
}

// Инициализируем драйвер postgres-js с пулом соединений
const client = postgres(connectionString, {
  max: 10, // Лимит пула: максимум 10 одновременных соединений
  idle_timeout: 20, // Закрывать неактивные соединения через 20 секунд
  connect_timeout: 10, // Таймаут на установку связи с базой данных
  prepare: false,
});

// Создаем и экспортируем объект db, через который модули будут слать SQL-запросы
export const db = drizzle(client, {
  schema: {
    ...usersSchema,
    ...catalogSchema,
    ...cartSchema,
    ...ordersSchema,
    ...inventorySchema,
    ...billingSchema,
    ...notificationsSchema,
    ...sharedSchema,
    ...sagaSchema,
  },
});

logger.info(
  "database",
  "PostgreSQL client successfully initialized (Supabase)",
);
