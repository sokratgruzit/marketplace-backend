import { Request, Response } from "express";
import { db } from "../../config/database";
import { redisConnection } from "../../config/redis";
import { notificationLogs } from "./notifications.schema";
import { eq, desc, and } from "drizzle-orm";
import { logger } from "../../shared/logger";
import Redis from "ioredis";

export class NotificationsController {
  private activeStreams: Map<string, Set<Response>> = new Map();
  private redisSubscriber: Redis;
  private isRedisSubscribed: boolean = false;

  constructor() {
    this.redisSubscriber = redisConnection.duplicate();

    // НАШЕ УЛУЧШЕНИЕ: Запрещаем автостарт сокета при импорте в Jest-тестах
    if (process.env.NODE_ENV !== "test") {
      this.initRedisMultiplexer();
    }
  }

  /**
   * Инициализация единого Wildcard-подписчика на весь инстанс ноды бэкенда.
   */
  public async initRedisMultiplexer(): Promise<void> {
    if (this.isRedisSubscribed) return;

    try {
      await this.redisSubscriber.psubscribe("notifications:*");
      this.isRedisSubscribed = true;

      logger.info(
        "notifications-controller",
        "Global Redis Pub/Sub multiplexer subscription successfully established for notifications context",
      );

      this.redisSubscriber.on("pmessage", (pattern, channel, message) => {
        const channelParts = channel.split(":");
        const userId = channelParts[1];
        if (!userId) return;

        const userSockets = this.activeStreams.get(userId);
        if (!userSockets || userSockets.size === 0) return;

        logger.info(
          "notifications-controller",
          `Multiplexer intercepted live event via Redis Pub/Sub. Broadcasting to active browser tabs`,
          { userId, activeTabsCount: userSockets.size },
        );

        const formattedMessage = `data: ${message}\n\n`;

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

    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    res.write(
      `data: ${JSON.stringify({ connected: true, timestamp: new Date().toISOString() })}\n\n`,
    );

    if (!this.activeStreams.has(userId)) {
      this.activeStreams.set(userId, new Set());
    }
    this.activeStreams.get(userId)!.add(res);

    logger.info(
      "notifications-controller",
      `New live SSE browser channel attached`,
      { userId, activeTabsCount: this.activeStreams.get(userId)!.size },
    );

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

  /**
   * НАШЕ УЛУЧШЕНИЕ: Публичный метод для принудительного тушения дублированного сокета в тестах
   */
  public async close(): Promise<void> {
    if (this.redisSubscriber) {
      try {
        await this.redisSubscriber.quit();
      } catch (err) {}
    }
  }
}

export const notificationsController = new NotificationsController();
