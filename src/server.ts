import "dotenv/config";
import "./modules/saga/saga.worker";
import { app } from "./app";
import { logger } from "./shared/logger";

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  logger.info(
    "server",
    `Monolith successfully started on http://localhost:${PORT}`,
  );
});
