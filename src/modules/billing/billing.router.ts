import { Router } from "express";
import { billingController } from "./billing.controller";
import { authenticateJWT } from "../../shared/auth.middleware";
import { authorizeRoles } from "../../shared/role.middleware";

const router = Router();

// Customer endpoint: Process/simulate invoice payment
router.post("/pay", authenticateJWT, billingController.pay);

// Vendor/Admin endpoints: Fetch wallet balance statistics
router.get(
  "/balance",
  authenticateJWT,
  authorizeRoles(["vendor", "admin"]),
  billingController.getVendorBalance,
);

// Vendor/Admin endpoints: Request currency payout extraction
router.post(
  "/payout",
  authenticateJWT,
  authorizeRoles(["vendor", "admin"]),
  billingController.requestPayout,
);

export const billingRouter = router;
