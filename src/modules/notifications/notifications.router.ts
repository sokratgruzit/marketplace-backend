import { Router } from "express";
import { notificationsController } from "./notifications.controller";
import { authenticateJWT } from "../../shared/auth.middleware";
import { authorizeSSE } from "../../shared/auth-sse.middleware";
import { authorizeRoles } from "../../shared/role.middleware";

const router = Router();

// [ROUTE 06] Открытие долгоживущего SSE-канала для браузерных пушей реального времени
router.get("/stream", authorizeSSE, notificationsController.stream);

// [ROUTE 30] Customer endpoint: Retrieve personal notification logs for the In-App Center
router.get("/my", authenticateJWT, notificationsController.getMyNotifications);

// [ROUTE 31] Administrative endpoint: Inspect notification audit trail for any specific user
router.get(
  "/user/:targetUserId",
  authenticateJWT,
  authorizeRoles(["admin"]),
  notificationsController.getUserNotificationsAsAdmin,
);

export const notificationsRouter = router;
