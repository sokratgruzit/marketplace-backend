import { Router } from "express";
import { monitoringController } from "./monitoring.controller";
import { authenticateJWT } from "../../shared/auth.middleware";

const router = Router();

router.get("/", authenticateJWT, monitoringController.getPlatformOverview);

export const monitoringRouter = router;
