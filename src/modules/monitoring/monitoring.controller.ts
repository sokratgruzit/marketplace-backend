import { Request, Response } from "express";
import { monitoringService } from "./monitoring.service";
import { logger } from "../../shared/logger";

export class MonitoringController {
  async getPlatformOverview(req: Request, res: Response): Promise<any> {
    try {
      const currentUser = req.user;

      if (!currentUser || currentUser.role !== "admin") {
        logger.warn(
          "monitoring-controller",
          `Access denied for user ${currentUser?.id}: admin role required`,
        );
        return res.status(403).json({
          error: "Access denied: Only administrators can access monitoring",
        });
      }

      const data = await monitoringService.getPlatformOverview();
      return res.status(200).json({
        success: true,
        data,
      });
    } catch (error: any) {
      logger.error("monitoring-controller", "Failed to load monitoring data", {
        error: error.message,
      });
      return res.status(500).json({
        error: "Failed to load platform monitoring metrics",
        details: error.message,
      });
    }
  }
}

export const monitoringController = new MonitoringController();
