import { Router } from "express";
import { disputesController } from "./disputes.controller";
import { authenticateJWT } from "../../shared/auth.middleware";
import { authorizeRoles } from "../../shared/role.middleware";

const router = Router();

// [ROUTE 34] POST /api/disputes | Открытие нового спора покупателем
router.post("/", authenticateJWT, disputesController.create);

// [ROUTE 35] POST /api/disputes/:id/messages | Отправка сообщения в чат диспута (Доступно всем участникам)
router.post("/:id/messages", authenticateJWT, disputesController.sendMessage);

// [ROUTE 36] GET /api/disputes/:id/messages | Получение истории чата спора (Доступно всем участникам)
router.get("/:id/messages", authenticateJWT, disputesController.getMessages);

// [ROUTE 37] POST /api/disputes/:id/resolve | Вынесение вердикта арбитража (Strict Admin Only)
router.post(
  "/:id/resolve",
  authenticateJWT,
  authorizeRoles(["admin"]),
  disputesController.resolve,
);

export const disputesRouter = router;
