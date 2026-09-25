import { Request, Response } from "express";
import { db } from "../../config/database";
import { redisConnection } from "../../config/redis";
import { notificationLogs } from "./notifications.schema";
import { eq, desc, and } from "drizzle-orm";
import { logger } from "../../shared/logger"; // Твой AppLogger
import Redis from "ioredis";

export class NotificationsController {
  // Локальный реестр активных сокетов текущего инстанса ноды: userId -> Set вкладок браузера
  private activeStreams: Map<string, Set<Response>> = new Map();
  private redisSubscriber: Redis;
  private isRedisSubscribed: boolean = false;

  constructor() {
    // ПРОДАКШЕН-СТАНДАРТ: Дублируем системное соединение ioredis для выделенного режима Pub/Sub
    this.redisSubscriber = redisConnection.duplicate();
    this.initRedisMultiplexer();
  }

  /**
   * Инициализация единого Wildcard-подписчика на весь инстанс ноды бэкенда.
   * Паттерн Мультиплексирования (Multiplexing) полностью устраняет утечки сокетов к Redis.
   */
  private async initRedisMultiplexer(): Promise<void> {
    if (this.isRedisSubscribed) return;

    try {
      // Подписываемся на паттерн каналов для всех пользователей маркетплейса
      await this.redisSubscriber.psubscribe("notifications:*");
      this.isRedisSubscribed = true;

      logger.info(
        "notifications-controller",
        "Global Redis Pub/Sub multiplexer subscription successfully established for notifications context",
      );

      // Перехватываем сообщения из Redis и точечно транслируем в Express-сокеты текущей ноды
      this.redisSubscriber.on("pmessage", (pattern, channel, message) => {
        // Извлекаем userId из имени канала "notifications:user_uuid"
        const channelParts = channel.split(":");
        const userId = channelParts[1];
        if (!userId) return;

        const userSockets = this.activeStreams.get(userId);
        if (!userSockets || userSockets.size === 0) return; // Пользователь держит сессию на другом инстансе бэкенда

        logger.info(
          "notifications-controller",
          `Multiplexer intercepted live event via Redis Pub/Sub. Broadcasting to active browser tabs`,
          { userId, activeTabsCount: userSockets.size },
        );

        const formattedMessage = `data: ${message}\n\n`;

        // Молниеносно выплескиваем буфер во все открытые вкладки браузера данного юзера
        for (const res of userSockets) {
          try {
            res.write(formattedMessage);
          } catch (err: any) {
            logger.error(
              "notifications-controller",
              "Failed writing buffer stream directly to browser pipe via multiplexer thread",
              { userId, error: err.message },
            );
          }
        }
      });
    } catch (error: any) {
      logger.error(
        "notifications-controller",
        "Fatal error initializing global Redis Pub/Sub channel multiplexer connection pool",
        { error: error.message },
      );
    }
  }

  /**
   * [ROUTE 06] GET /api/notifications/stream | Удержание долгоживущего SSE-соединения
   */
  public stream = async (req: Request, res: Response): Promise<void> => {
    const userId = req.user?.id;

    if (!userId) {
      res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
      return;
    }

    // 1. Выставляем жесткие HTTP-заголовки Server-Sent Events и намертво отключаем прокси-буферизацию Nginx
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    // 2. Отправляем стартовое приветственное сообщение для подтверждения успешного соединения
    res.write(
      `data: ${JSON.stringify({ connected: true, timestamp: new Date().toISOString() })}\n\n`,
    );

    // 3. Атомарно регистрируем сокет текущей вкладки в реестр активных сессий ноды
    if (!this.activeStreams.has(userId)) {
      this.activeStreams.set(userId, new Set());
    }
    this.activeStreams.get(userId)!.add(res);

    logger.info(
      "notifications-controller",
      `New live SSE browser channel attached`,
      { userId, activeTabsCount: this.activeStreams.get(userId)!.size },
    );

    // 4. Пассивный хук очистки памяти: срабатывает мгновенно при дисконнекте сокета ОС, защищая от Memory Leaks
    const cleanup = () => {
      const userSockets = this.activeStreams.get(userId);
      if (userSockets) {
        userSockets.delete(res);
        if (userSockets.size === 0) {
          this.activeStreams.delete(userId);
          logger.info(
            "notifications-controller",
            "All active SSE tabs closed. User wiped from memory registry",
            { userId },
          );
        } else {
          logger.info("notifications-controller", `Single SSE tab closed`, {
            userId,
            remainingTabsCount: userSockets.size,
          });
        }
      }
      try {
        res.end();
      } catch (e) {}
    };

    req.on("close", cleanup);
  };

  /**
   * [ROUTE 30] Handle fetching notification history for the authenticated user
   */
  async getMyNotifications(req: Request, res: Response): Promise<any> {
    const contextUserId = req.user?.id;

    if (!contextUserId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      const logs = await db
        .select()
        .from(notificationLogs)
        .where(eq(notificationLogs.userId, contextUserId))
        .orderBy(desc(notificationLogs.createdAt));

      return res.status(200).json({
        success: true,
        data: logs,
      });
    } catch (error: any) {
      logger.error(
        "notifications-controller",
        "Exception caught while retrieving personal notification history",
        {
          error: error.message,
          userId: contextUserId,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * [ROUTE 31] Administrative endpoint: Fetch notification history for any specific user
   */
  async getUserNotificationsAsAdmin(req: Request, res: Response): Promise<any> {
    const { targetUserId } = req.params;

    if (!targetUserId || typeof targetUserId !== "string") {
      return res
        .status(400)
        .json({ error: 'Bad Request: "targetUserId" parameter is required' });
    }

    try {
      const logs = await db
        .select()
        .from(notificationLogs)
        .where(eq(notificationLogs.userId, targetUserId))
        .orderBy(desc(notificationLogs.createdAt));

      return res.status(200).json({
        success: true,
        data: logs,
      });
    } catch (error: any) {
      logger.error(
        "notifications-controller",
        "Admin log inspection execution failed",
        {
          error: error.message,
          targetUserId,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }
}

export const notificationsController = new NotificationsController();
