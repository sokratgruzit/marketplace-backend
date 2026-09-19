import Redis from "ioredis";
import { logger } from "../shared/logger";

const redisHost = process.env.REDIS_HOST || "localhost";
const redisPort = parseInt(process.env.REDIS_PORT || "6379", 10);

// Инициализируем инстанс подключения к Redis
export const redisConnection = new Redis({
  host: redisHost,
  port: redisPort,
  maxRetriesPerRequest: null, // Строгое требование BullMQ для стабильной обработки задач
});

redisConnection.on("connect", () => {
  logger.info(
    "redis",
    `Successfully connected to Redis instance at ${redisHost}:${redisPort}`,
  );
});

redisConnection.on("error", (error) => {
  logger.error(
    "redis",
    "Critical error occurred inside Redis connection pool",
    {
      error: error.message,
    },
  );
});
