import { Queue, Worker, Job } from "bullmq";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/database";
import { redisConnection } from "../config/redis";
import { outboxEvents } from "./outbox.schema";
import { logger } from "./logger";

export interface IntegrationEvent {
  id: string;
  module: string;
  eventName: string;
  timestamp: string;
  payload: any;
}

// Имя нашей изолированной глобальной очереди событий в Redis
export const INTEGRATION_EVENTS_QUEUE_NAME = "shared-integration-events-queue";

class EventBus {
  private queue: Queue<IntegrationEvent>;
  private worker: Worker<IntegrationEvent> | null = null;
  private handlers: Map<
    string,
    ((event: IntegrationEvent) => Promise<void>)[]
  > = new Map();
  private static instance: EventBus;

  private constructor() {
    // 1. Инициализируем очередь BullMQ для мгновенной фиксации событий в Redis
    this.queue = new Queue<IntegrationEvent>(INTEGRATION_EVENTS_QUEUE_NAME, {
      connection: redisConnection,
      defaultJobOptions: {
        attempts: 3, // Retry policy при сбоях сети/инфраструктуры
        backoff: {
          type: "exponential",
          delay: 2000, // 2с, 4с, 8с...
        },
        removeOnComplete: true, // Чистим память Redis после успеха
        removeOnFail: false, // Сохраняем логи сбоев в Redis для аудита
      },
    });

    // 2. Запускаем фоновый воркер Redis для асинхронного разбора событий
    this.startRedisEventWorker();

    // 3. Запускаем аварийный фоновый спасатель базы данных
    this.startOutboxWorker();
  }

  public static getInstance(): EventBus {
    if (!EventBus.instance) {
      EventBus.instance = new EventBus();
    }
    return EventBus.instance;
  }

  /**
   * Публикация интеграционного события: Сохранение страховки на диск + мгновенный пуш в Redis
   */
  public async publish(
    module: string,
    eventName: string,
    payload: any,
  ): Promise<void> {
    const eventId = crypto.randomUUID();
    const eventTimestamp = new Date().toISOString();

    try {
      // Шаг 1: Персистентная запись в таблицу shared.outbox_events (Страховка для надежности)
      await db.insert(outboxEvents).values({
        id: eventId,
        module,
        eventName,
        payload,
        status: "unprocessed",
        attempts: "0",
        createdAt: new Date(),
      });

      logger.info(
        "shared-event-bus",
        `Event successfully logged to PostgreSQL Outbox database table`,
        { eventId, eventName },
      );

      // Шаг 2: МГНОВЕННЫЙ АСИНХРОННЫЙ ХАЙВЕЙ — скидываем событие в Redis
      const event: IntegrationEvent = {
        id: eventId,
        module,
        eventName,
        timestamp: eventTimestamp,
        payload,
      };

      await this.queue.add(`event-${eventName}-${eventId}`, event, {
        jobId: eventId, // Сквозной ID для исключения дубликатов при повторной обработке
      });

      logger.info(
        "shared-event-bus",
        `Event successfully pushed to fast Redis cache queue`,
        { eventId, eventName },
      );
    } catch (error: any) {
      logger.error(
        "shared-event-bus",
        `Critical fail: Event flow routing interrupted`,
        { module, eventName, error: error.message },
      );
      throw error;
    }
  }

  /**
   * Подписка на интеграционное событие: регистрация обработчика в карте
   */
  public subscribe(
    eventName: string,
    handler: (event: IntegrationEvent) => Promise<void>,
  ): void {
    if (!this.handlers.has(eventName)) {
      this.handlers.set(eventName, []);
    }
    this.handlers.get(eventName)!.push(handler);

    logger.info(
      "shared-event-bus",
      `Reliable background subscription registered for -> [${eventName}]`,
    );
  }

  /**
   * Внутренний воркер BullMQ: Разбирает задачи из Redis и последовательно пинает обработчики
   */
  private startRedisEventWorker(): void {
    this.worker = new Worker<IntegrationEvent>(
      INTEGRATION_EVENTS_QUEUE_NAME,
      async (job: Job<IntegrationEvent>) => {
        const event = job.data;
        const registeredHandlers = this.handlers.get(event.eventName);

        if (!registeredHandlers || registeredHandlers.length === 0) {
          // Если обработчиков нет — просто закрываем задачу
          await db
            .update(outboxEvents)
            .set({ status: "processed", processedAt: new Date() })
            .where(eq(outboxEvents.id, event.id));
          return;
        }

        logger.info(
          "shared-event-bus",
          `Redis background worker fetched event lease. Triggering module handlers...`,
          { eventId: event.id, name: event.eventName },
        );

        // Итерируемся по зарегистрированным функциям модулей в фоне
        for (const handler of registeredHandlers) {
          try {
            await handler(event);

            // При успешной обработке переводим статус строки в базе в 'processed'
            await db
              .update(outboxEvents)
              .set({
                status: "processed",
                processedAt: new Date(),
              })
              .where(eq(outboxEvents.id, event.id));
          } catch (err: any) {
            logger.error(
              "shared-event-bus",
              `Background execution failed for consumer handling -> ${event.eventName}`,
              { eventId: event.id, error: err.message },
            );

            // При ошибке обновляем статус на failed и наращиваем попытки для Retry-политики
            await db
              .update(outboxEvents)
              .set({
                status: "failed",
                attempts: sql`${outboxEvents.attempts}::integer + 1`,
              })
              .where(eq(outboxEvents.id, event.id));

            throw err; // Кидаем ошибку воркеру BullMQ, чтобы он сделал повторную попытку через Redis
          }
        }
      },
      { connection: redisConnection, concurrency: 5 }, // Ограничиваем конкурентность, защищая пулер СУБД
    );

    this.worker.on("failed", (job, error) => {
      logger.error(
        "shared-event-bus",
        `Event job pool leasing completely failed inside BullMQ`,
        {
          jobId: job?.id,
          error: error.message,
        },
      );
    });
  }

  /**
   * Аварийный фоновый воркер. В продакшене просыпается редко (раз в 30 минут),
   * чтобы найти зависшие из-за сбоев сети строки в PostgreSQL и довыстрелить их в Redis.
   */
  private startOutboxWorker(): void {
    setInterval(async () => {
      try {
        // Мимолётный селект SKIP LOCKED: забираем пачку и СРАЗУ закрываем транзакцию
        const recordsToProcess = await db.transaction(async (tx) => {
          const rows = await tx
            .select()
            .from(outboxEvents)
            .where(
              sql`${outboxEvents.status} IN ('unprocessed', 'failed') AND ${outboxEvents.attempts}::integer < 5`,
            )
            .for("update", { skipLocked: true })
            .limit(5);

          if (rows.length === 0) return [];

          const ids = rows.map((r) => r.id);

          await tx
            .update(outboxEvents)
            .set({ status: "processing" })
            .where(sql`${outboxEvents.id} IN ${ids}`);

          return rows;
        });

        if (!recordsToProcess || recordsToProcess.length === 0) return;

        for (const record of recordsToProcess) {
          try {
            logger.info(
              "shared-event-bus",
              `Backup recovery worker is pushing stale db event row back to Redis pipeline`,
              { eventId: record.id, eventName: record.eventName },
            );

            const event: IntegrationEvent = {
              id: record.id,
              module: record.module,
              eventName: record.eventName,
              timestamp: record.createdAt.toISOString(),
              payload: record.payload,
            };

            // Перевыстреливаем задачу в Redis
            await this.queue.add(
              `event-recovery-${event.eventName}-${event.id}`,
              event,
              {
                jobId: event.id,
              },
            );
          } catch (rowError: any) {
            logger.error(
              "shared-event-bus",
              "Fallback data synchronization pipeline crashed on entry",
              { eventId: record.id, error: rowError.message },
            );

            await db
              .update(outboxEvents)
              .set({
                status: "unprocessed",
                attempts: sql`${outboxEvents.attempts}::integer + 1`,
              })
              .where(eq(outboxEvents.id, record.id));
          }
        }
      } catch (err: any) {
        logger.error(
          "shared-event-bus",
          "Exception caught within backup database Outbox recovery loop channel",
          { error: err.message },
        );
      }
    }, 1800000); // Редкий интервал в 30 минут для стопроцентной безопасности Supabase
  }
}

export const eventBus = EventBus.getInstance();
