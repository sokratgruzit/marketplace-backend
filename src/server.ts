import "dotenv/config";
// Импортируем сборку Express-приложения без расширений
import { app } from "./app";
// Пробуждаем фоновый воркер Саги BullMQ
import "./modules/saga/saga.worker";
import { logger } from "./shared/logger";

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  logger.info(
    "server",
    `Monolith successfully started on http://localhost:${PORT}`,
  );
});
