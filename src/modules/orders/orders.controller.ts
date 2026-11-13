import { Request, Response } from "express";
import { ordersService } from "./orders.service";
import { logger } from "../../shared/logger";

export class OrdersController {
  /**
   * Handle order creation request
   */
  async create(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    const { items, shippingAddress, pickupAddress } = req.body;

    if (!userId) {
      logger.warn(
        "orders-controller",
        "Order creation attempt blocked: Unauthorized user context missing",
      );
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      logger.warn(
        "orders-controller",
        "Invalid order items array provided in request payload",
        { userId },
      );
      return res
        .status(400)
        .json({ error: 'Bad Request: "items" must be a non-empty array' });
    }

    try {
      const newOrder = await ordersService.createOrder(
        userId,
        items,
        shippingAddress,
        pickupAddress,
      );
      return res.status(201).json({
        success: true,
        message: "Order created successfully",
        data: newOrder,
      });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught during order process execution",
        {
          error: error.message,
          userId,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle fetching all orders for the current user
   */
  async getAll(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      const userOrders = await ordersService.getUserOrders(userId);
      return res.json({ success: true, data: userOrders });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught while retrieving user orders",
        { error: error.message, userId },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle fetching all orders containing products of the current vendor
   */
  async getVendorOrders(req: Request, res: Response): Promise<any> {
    const vendorId = req.user?.id;

    if (!vendorId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      const vendorOrders = await ordersService.getVendorOrders(vendorId);
      return res.json({ success: true, data: vendorOrders });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught while retrieving vendor orders",
        { error: error.message, vendorId },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle fetching detailed info for a specific order
   */
  async getById(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    const orderId = req.params.id as string;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      const order = await ordersService.getOrderById(orderId, userId);
      if (!order) {
        return res
          .status(404)
          .json({ error: "Not Found: Order not found or access denied" });
      }
      return res.json({ success: true, data: order });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught while retrieving order details",
        { error: error.message, orderId, userId },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle updating order status (Typically for Admins or Payment systems)
   */
  async changeStatus(req: Request, res: Response): Promise<any> {
    const orderId = req.params.id as string;
    const { status } = req.body;

    if (!status) {
      return res
        .status(400)
        .json({ error: 'Bad Request: "status" field is required' });
    }

    try {
      const updatedOrder = await ordersService.updateStatus(orderId, status);
      return res.json({
        success: true,
        message: "Order status updated successfully",
        data: updatedOrder,
      });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught during order status modification",
        { error: error.message, orderId },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle updating order status and tracking number by the vendor
   */
  async changeVendorStatus(req: Request, res: Response): Promise<any> {
    const vendorId = req.user?.id;
    const orderId = req.params.id as string;
    const { status, trackingNumber } = req.body;

    if (!vendorId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    if (!status) {
      return res
        .status(400)
        .json({ error: 'Bad Request: "status" field is required' });
    }

    try {
      const updatedOrder = await ordersService.updateVendorOrderStatus(
        orderId,
        vendorId,
        status,
        trackingNumber,
      );
      return res.json({
        success: true,
        message: "Order status updated by vendor successfully",
        data: updatedOrder,
      });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught during vendor order status modification",
        { error: error.message, orderId, vendorId },
      );

      if (
        error.message.includes("not found") ||
        error.message.includes("access denied")
      ) {
        return res.status(404).json({ error: error.message });
      }
      if (error.message.includes("Invalid vendor status")) {
        return res.status(400).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle self-service order cancellation by the customer
   */
  async cancel(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    const orderId = req.params.id as string;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    try {
      const cancelledOrder = await ordersService.cancelOrder(orderId, userId);
      return res.json({
        success: true,
        message: "Order cancelled successfully",
        data: cancelledOrder,
      });
    } catch (error: any) {
      logger.error(
        "orders-controller",
        "Exception caught during customer order cancellation",
        {
          error: error.message,
          orderId,
          userId,
        },
      );

      // Distinguish client business logic validation failures from database crashes
      if (
        error.message.includes("not found") ||
        error.message.includes("access denied")
      ) {
        return res.status(404).json({ error: error.message });
      }
      if (error.message.includes("Cannot cancel")) {
        return res.status(400).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }
}

export const ordersController = new OrdersController();
