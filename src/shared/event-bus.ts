import { EventEmitter } from "events";
import { eq, sql } from "drizzle-orm";
import { db } from "../config/database";
import { outboxEvents } from "./outbox.schema";
import { logger } from "./logger";

export interface IntegrationEvent {
  id: string;
  module: string;
  eventName: string;
  timestamp: string;
  payload: any;
}

class EventBus {
  private emitter: EventEmitter;
  private static instance: EventBus;

  private constructor() {
    this.emitter = new EventEmitter();
    this.emitter.setMaxListeners(100);

    // Запускаем фоновый воркер для обработки зависших или упавших событий
    this.startOutboxWorker();
  }

  public static getInstance(): EventBus {
    if (!EventBus.instance) {
      EventBus.instance = new EventBus();
    }
    return EventBus.instance;
  }

  /**
   * Публикация интеграционного события с гарантированной записью в PostgreSQL Outbox table
   */
  public async publish(
    module: string,
    eventName: string,
    payload: any,
  ): Promise<void> {
    const eventId = crypto.randomUUID();

    try {
      // 1. Сохраняем событие в таблицу shared.outbox_events в формате JSONB
      await db.insert(outboxEvents).values({
        id: eventId,
        module,
        eventName,
        payload, // Drizzle автоматически сериализует объект для jsonb колонки
        status: "unprocessed",
        attempts: "0",
        createdAt: new Date(),
      });

      logger.info(
        "shared-event-bus",
        `Event committed to PostgreSQL Outbox table`,
        {
          eventId,
          module,
          eventName,
        },
      );

      // 2. Делаем неблокирующую мгновенную попытку доставки подписчикам внутри приложения
      const event: IntegrationEvent = {
        id: eventId,
        module,
        eventName,
        timestamp: new Date().toISOString(),
        payload,
      };
      this.emitWithRetry(event, 3);
    } catch (error: any) {
      logger.error(
        "shared-event-bus",
        `Critical: Failed to save event to PostgreSQL Outbox`,
        {
          module,
          eventName,
          error: error.message,
        },
      );
      throw error;
    }
  }

  /**
   * Подписка на интеграционное событие
   */
  public subscribe(
    eventName: string,
    handler: (event: IntegrationEvent) => Promise<void>,
  ): void {
    this.emitter.on(eventName, async (event: IntegrationEvent) => {
      try {
        // Выполняем код подписчика
        await handler(event);

        // При успешной обработке переводим статус в 'processed' и пишем время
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
          `Subscriber failed to execute for event: ${eventName}`,
          {
            eventId: event.id,
            error: err.message,
          },
        );

        // При ошибке инкрементируем количество попыток и ставим статус 'failed'
        await db
          .update(outboxEvents)
          .set({
            status: "failed",
            attempts: sql`${outboxEvents.attempts}::integer + 1`,
          })
          .where(eq(outboxEvents.id, event.id));
      }
    });

    logger.info(
      "shared-event-bus",
      `Reliable event listener successfully registered for -> ${eventName}`,
    );
  }

  /**
   * Внутренний эммитер событий с политикой повторных попыток (Retry Policy)
   */
  private async emitWithRetry(
    event: IntegrationEvent,
    retriesLeft: number,
  ): Promise<void> {
    try {
      this.emitter.emit(event.eventName, event);
    } catch (err) {
      if (retriesLeft > 0) {
        logger.warn(
          "shared-event-bus",
          `Local event emission failed. Retrying... Attempts left: ${retriesLeft}`,
          {
            eventId: event.id,
          },
        );
        setTimeout(() => this.emitWithRetry(event, retriesLeft - 1), 1000);
      }
    }
  }

  /**
   * Фоновый воркер, который раз в 10 секунд подхватывает необработанные или сбойные события из базы данных
   */
  private startOutboxWorker(): void {
    setInterval(async () => {
      try {
        // Запускаем атомарную транзакцию с конкурентной блокировкой строк
        await db.transaction(async (tx) => {
          // Выгребаем из Supabase события, блокируя строки от чтения другими процессами/воркерами
          const staleRecords = await tx
            .select()
            .from(outboxEvents)
            .where(
              sql`${outboxEvents.status} IN ('unprocessed', 'failed') AND ${outboxEvents.attempts}::integer < 5`,
            )
            .for("update", { skipLocked: true }); // Исключаем Race Conditions и двойную вычитку

          for (const record of staleRecords) {
            logger.info(
              "shared-event-bus",
              `Background worker is capturing and processing event from PostgreSQL row`,
              {
                eventId: record.id,
                eventName: record.eventName,
              },
            );

            // Мгновенно переводим статус строки в промежуточный 'processing', чтобы зафиксировать владение
            await tx
              .update(outboxEvents)
              .set({ status: "processing" })
              .where(eq(outboxEvents.id, record.id));

            const event: IntegrationEvent = {
              id: record.id,
              module: record.module,
              eventName: record.eventName,
              timestamp: record.createdAt.toISOString(),
              payload: record.payload, // Нативный объект из jsonb
            };

            // Триггерим отправку подписчикам
            this.emitWithRetry(event, 1);
          }
        });
      } catch (err: any) {
        logger.error(
          "shared-event-bus",
          "Exception caught within background database Outbox worker loop",
          {
            error: err.message,
          },
        );
      }
    }, 10000);
  }
}

export const eventBus = EventBus.getInstance();
