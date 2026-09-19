import { Request, Response } from "express";
import { billingService } from "./billing.service";
import { db } from "../../config/database";
import { vendorBalances } from "./billing.schema";
import { eq } from "drizzle-orm";
import { logger } from "../../shared/logger";

export class BillingController {
  /**
   * Handle invoice payment simulation by a customer
   */
  async pay(req: Request, res: Response): Promise<any> {
    const { invoiceId } = req.body;
    const userId = req.user?.id;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    if (!invoiceId || typeof invoiceId !== "string") {
      return res
        .status(400)
        .json({
          error: 'Bad Request: "invoiceId" is required and must be a string',
        });
    }

    try {
      // Simulate external payment gateway transaction identifier
      const mockGatewayTxId = `ch_${crypto.randomUUID().substring(0, 18)}`;

      const updatedInvoice = await billingService.processInvoicePayment(
        invoiceId,
        mockGatewayTxId,
      );

      return res.status(200).json({
        success: true,
        message: "Invoice paid successfully",
        data: updatedInvoice,
      });
    } catch (error: any) {
      logger.error(
        "billing-controller",
        "Exception caught during invoice payment execution",
        {
          error: error.message,
          invoiceId,
          userId,
        },
      );

      if (error.message.includes("not found")) {
        return res.status(404).json({ error: error.message });
      }
      if (error.message.includes("already paid")) {
        return res.status(400).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle fetching balance summary for the authenticated vendor
   */
  async getVendorBalance(req: Request, res: Response): Promise<any> {
    const vendorId = req.user?.id;

    if (!vendorId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: Vendor contextual data missing" });
    }

    try {
      const [wallet] = await db
        .select()
        .from(vendorBalances)
        .where(eq(vendorBalances.vendorId, vendorId))
        .limit(1);

      return res.status(200).json({
        success: true,
        data: {
          vendorId,
          balance: wallet ? wallet.balance : 0,
          heldBalance: wallet ? wallet.heldBalance : 0,
        },
      });
    } catch (error: any) {
      logger.error(
        "billing-controller",
        "Exception caught while retrieving vendor wallet balance",
        {
          error: error.message,
          vendorId,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * Handle payout withdrawal request from a vendor wallet pool
   */
  async requestPayout(req: Request, res: Response): Promise<any> {
    const vendorId = req.user?.id;
    const { amount } = req.body;

    if (!vendorId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: Vendor contextual data missing" });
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
      const updatedWallet = await billingService.payoutVendor(vendorId, amount);

      return res.status(200).json({
        success: true,
        message: "Payout processed successfully",
        data: {
          vendorId: updatedWallet.vendorId,
          remainingBalance: updatedWallet.balance,
          heldBalance: updatedWallet.heldBalance,
        },
      });
    } catch (error: any) {
      logger.error(
        "billing-controller",
        "Exception caught during vendor payout execution loop",
        {
          error: error.message,
          vendorId,
          amount,
        },
      );

      if (error.message.includes("Insufficient accessible balance")) {
        return res.status(400).json({ error: error.message });
      }

      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }
}

export const billingController = new BillingController();
