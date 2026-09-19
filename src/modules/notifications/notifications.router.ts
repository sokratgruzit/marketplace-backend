import { Router } from "express";
import { notificationsController } from "./notifications.controller";
import { authenticateJWT } from "../../shared/auth.middleware";
import { authorizeRoles } from "../../shared/role.middleware";

const router = Router();

// Customer endpoint: Retrieve personal notification logs for the In-App Center
router.get("/my", authenticateJWT, notificationsController.getMyNotifications);

// Administrative endpoint: Inspect notification audit trail for any specific user
router.get(
  "/user/:targetUserId",
  authenticateJWT,
  authorizeRoles(["admin"]),
  notificationsController.getUserNotificationsAsAdmin,
);

export const notificationsRouter = router;
