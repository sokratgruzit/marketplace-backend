import { Request, Response } from "express";
import { db } from "../../config/database";
import { notificationLogs } from "./notifications.schema";
import { eq, desc, and } from "drizzle-orm";
import { logger } from "../../shared/logger";

export class NotificationsController {
  /**
   * Handle fetching notification history for the authenticated user
   */
  async getMyNotifications(req: Request, res: Response): Promise<any> {
    const contextUserId = req.user?.id;
    const contextUserRole = req.user?.role;

    // Safety fallback check for user context middleware
    if (!contextUserId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      // Execute query fetching logs sorted by newest creation timestamp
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
   * Administrative endpoint: Fetch notification history for any specific user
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
