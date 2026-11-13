import { Router } from "express";
import { ordersController } from "./orders.controller";
import { authenticateJWT } from "../../shared/auth.middleware";
import { authorizeRoles } from "../../shared/role.middleware";

const router = Router();

// All order endpoints require a valid JWT token
router.post("/create", authenticateJWT, ordersController.create);
router.get("/", authenticateJWT, ordersController.getAll);

// Vendor-specific order endpoints (must be registered before /:id)
router.get(
  "/vendor",
  authenticateJWT,
  authorizeRoles(["vendor"]),
  ordersController.getVendorOrders,
);

router.patch(
  "/:id/vendor-status",
  authenticateJWT,
  authorizeRoles(["vendor"]),
  ordersController.changeVendorStatus,
);

router.get("/:id", authenticateJWT, ordersController.getById);

// Endpoint for the customer to cancel their own pending order
router.post("/:id/cancel", authenticateJWT, ordersController.cancel);

// Strictly restrict administrative status management to admin role only
router.patch(
  "/:id/status",
  authenticateJWT,
  authorizeRoles(["admin"]),
  ordersController.changeStatus,
);

export const ordersRouter = router;
