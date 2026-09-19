import { Request, Response } from "express";
import { inventoryService } from "./inventory.service";
import { logger } from "../../shared/logger";

export class InventoryController {
  /**
   * Public endpoint: Fetch current stock levels for a specific product
   */
  async getProductStock(req: Request, res: Response): Promise<any> {
    const { productId } = req.params;

    if (!productId || typeof productId !== "string") {
      return res
        .status(400)
        .json({ error: 'Bad Request: "productId" parameter is required' });
    }

    try {
      const stockRecord = await inventoryService.getStockByProductId(productId);

      if (!stockRecord) {
        return res
          .status(404)
          .json({
            error: `Inventory record not found for product ID: ${productId}`,
          });
      }

      return res.status(200).json({
        success: true,
        data: {
          productId: stockRecord.productId,
          stock: stockRecord.stock,
          reserved: stockRecord.reserved,
          available: stockRecord.stock - stockRecord.reserved,
        },
      });
    } catch (error: any) {
      logger.error(
        "inventory-controller",
        "Exception caught while retrieving product stock levels",
        {
          error: error.message,
          productId,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Vendor/Admin endpoint: Relative stock replenishment (+ amount)
   */
  async replenish(req: Request, res: Response): Promise<any> {
    const { productId, amount } = req.body;
    const vendorId = req.user?.id;

    if (!vendorId) {
      logger.warn(
        "inventory-controller",
        "Fulfillment attempt blocked: Vendor context missing",
      );
      return res
        .status(401)
        .json({ error: "Unauthorized: Vendor contextual data missing" });
    }

    if (!productId || typeof productId !== "string") {
      return res
        .status(400)
        .json({
          error: 'Bad Request: "productId" is required and must be a string',
        });
    }

    if (!amount || typeof amount !== "number" || amount <= 0) {
      return res
        .status(400)
        .json({
          error:
            'Bad Request: "amount" must be a positive integer greater than zero',
        });
    }

    try {
      const updatedInventory = await inventoryService.addStock(
        productId,
        amount,
      );

      return res.status(200).json({
        success: true,
        message: "Product stock level replenished successfully",
        data: {
          productId: updatedInventory.productId,
          stock: updatedInventory.stock,
          reserved: updatedInventory.reserved,
          available: updatedInventory.stock - updatedInventory.reserved,
        },
      });
    } catch (error: any) {
      logger.error(
        "inventory-controller",
        "Exception caught during inventory fulfillment loop",
        {
          error: error.message,
          productId,
          vendorId,
        },
      );

      if (error.message.includes("not found")) {
        return res.status(404).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Vendor/Admin endpoint: Absolute stock audit modification (Hard override)
   */
  async adjustAbsolute(req: Request, res: Response): Promise<any> {
    const { productId, exactAmount } = req.body;
    const vendorId = req.user?.id;

    if (!vendorId) {
      logger.warn(
        "inventory-controller",
        "Stock override attempt blocked: Vendor context missing",
      );
      return res
        .status(401)
        .json({ error: "Unauthorized: Vendor contextual data missing" });
    }

    if (!productId || typeof productId !== "string") {
      return res
        .status(400)
        .json({
          error: 'Bad Request: "productId" is required and must be a string',
        });
    }

    if (
      exactAmount === undefined ||
      typeof exactAmount !== "number" ||
      exactAmount < 0
    ) {
      return res
        .status(400)
        .json({
          error: 'Bad Request: "exactAmount" must be a non-negative integer',
        });
    }

    try {
      const updatedInventory = await inventoryService.updateAbsoluteStock(
        productId,
        exactAmount,
      );

      return res.status(200).json({
        success: true,
        message: "Absolute stock level updated successfully",
        data: {
          productId: updatedInventory.productId,
          stock: updatedInventory.stock,
          reserved: updatedInventory.reserved,
          available: updatedInventory.stock - updatedInventory.reserved,
        },
      });
    } catch (error: any) {
      logger.error(
        "inventory-controller",
        "Exception caught during absolute stock override process",
        {
          error: error.message,
          productId,
          vendorId,
        },
      );

      if (error.message.includes("not found")) {
        return res.status(404).json({ error: error.message });
      }
      if (error.message.includes("Cannot set stock")) {
        return res.status(400).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }
}

export const inventoryController = new InventoryController();
