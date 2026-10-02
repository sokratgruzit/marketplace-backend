import { eq } from "drizzle-orm";
import { db } from "../../config/database";
import {
  invoices,
  transactions,
  vendorBalances,
  vendorInvoiceSplits,
  platformBalances,
} from "./billing.schema";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";

export interface InvoiceSplitInput {
  vendorId: string;
  amount: number;
}

export class BillingService {
  /**
   * Issue a new invoice for an order along with its vendor splits
   */
  async createInvoice(
    orderId: string,
    userId: string,
    amount: number,
    splits: InvoiceSplitInput[],
  ): Promise<any> {
    try {
      const newInvoice = await db.transaction(async (tx) => {
        // 1. Создаем запись инвойса в таблице invoices
        const [insertedInvoice] = await tx
          .insert(invoices)
          .values({
            orderId,
            userId,
            amount,
            status: "unpaid",
          })
          .returning();

        // 2. Если массив сплитов передан, сохраняем их в таблицу vendorInvoiceSplits
        if (splits && splits.length > 0) {
          const splitsToInsert = splits.map((split) => ({
            invoiceId: insertedInvoice.id,
            vendorId: split.vendorId,
            amount: split.amount,
          }));

          await tx.insert(vendorInvoiceSplits).values(splitsToInsert);
        }

        return insertedInvoice;
      });

      logger.info(
        "billing-service",
        "Invoice and vendor splits issued successfully",
        {
          invoiceId: newInvoice.id,
          orderId,
        },
      );
      return newInvoice;
    } catch (error: any) {
      logger.error("billing-service", "Failed to issue invoice with splits", {
        error: error.message,
        orderId,
      });
      throw error;
    }
  }

  /**
   * Process and simulate payment execution for an invoice completely decoupled from Saga
   */
  async processInvoicePayment(
    invoiceId: string,
    gatewayTxId: string,
  ): Promise<any> {
    try {
      const result = await db.transaction(async (tx) => {
        const [invoice] = await tx
          .select()
          .from(invoices)
          .where(eq(invoices.id, invoiceId))
          .for("update")
          .limit(1);

        if (!invoice) {
          throw new Error(`Invoice with ID ${invoiceId} not found`);
        }

        if (invoice.status === "paid") {
          throw new Error(`Invoice ${invoiceId} is already paid`);
        }

        if (invoice.status === "failed") {
          throw new Error(
            `Cannot pay invoice ${invoiceId} because it is cancelled/failed`,
          );
        }

        // 1. Обновляем статус инвойса на paid
        const [updatedInvoice] = await tx
          .update(invoices)
          .set({ status: "paid", updatedAt: new Date() })
          .where(eq(invoices.id, invoiceId))
          .returning();

        // 2. Аудит financial движения в таблицу транзакций
        await tx.insert(transactions).values({
          invoiceId: invoice.id,
          type: "charge",
          amount: invoice.amount,
          gateway: "simulation",
          gatewayTransactionId: gatewayTxId,
          status: "success",
        });

        return updatedInvoice;
      });

      logger.info(
        "billing-service",
        "Invoice processed and paid successfully",
        {
          invoiceId: result.id,
          orderId: result.orderId,
        },
      );

      // АСИНХРОННЫЙ ХАЙВЕЙ: Мгновенно отправляем событие об оплате в Redis шину. База свободна!
      await eventBus.publish("billing", "billing.invoice_paid", {
        invoiceId: result.id,
        orderId: result.orderId,
        userId: result.userId,
        amount: result.amount,
      });

      return result;
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Payment processing loop execution failed",
        { error: error.message, invoiceId },
      );
      throw error;
    }
  }

  /**
   * Place vendor earnings into escrow holding upon successful payment verification
   */
  async holdVendorFunds(vendorId: string, amount: number): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(vendorBalances)
          .where(eq(vendorBalances.vendorId, vendorId))
          .limit(1);

        if (rows.length === 0) {
          await tx
            .insert(vendorBalances)
            .values({
              vendorId,
              balance: 0,
              heldBalance: amount,
            })
            .returning();
        } else {
          const wallet = rows[0];
          await tx
            .update(vendorBalances)
            .set({
              heldBalance: wallet.heldBalance + amount,
              updatedAt: new Date(),
            })
            .where(eq(vendorBalances.vendorId, vendorId));
        }
      });

      logger.info(
        "billing-service",
        "Vendor earnings successfully routed to escrow hold",
        { vendorId, amount },
      );
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Failed to lock earnings inside escrow holding",
        { error: error.message, vendorId },
      );
      throw error;
    }
  }

  /**
   * Transfer earnings from held lock pool to absolute accessible balances upon item delivery
   */
  async releaseVendorFunds(vendorId: string, amount: number): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        const [wallet] = await tx
          .select()
          .from(vendorBalances)
          .where(eq(vendorBalances.vendorId, vendorId))
          .for("update")
          .limit(1);

        if (!wallet || wallet.heldBalance < amount) {
          throw new Error(
            `Escrow balance validation mismatch for vendor ID: ${vendorId}. Requested release: ${amount}`,
          );
        }

        await tx
          .update(vendorBalances)
          .set({
            heldBalance: Math.max(0, wallet.heldBalance - amount),
            balance: wallet.balance + amount,
            updatedAt: new Date(),
          })
          .where(eq(vendorBalances.vendorId, vendorId));
      });

      logger.info(
        "billing-service",
        "Escrow funds successfully released to vendor general wallet balance",
        { vendorId, amount },
      );
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Escrow funds settlement routing failed",
        { error: error.message, vendorId },
      );
      throw error;
    }
  }
  
  /**
   * Safe and atomic transfer of shipping tariffs to the platform's immutable balance pool
   */
  async releasePlatformShippingFunds(amount: number): Promise<void> {
    if (amount <= 0) return;

    try {
      await db.transaction(async (tx) => {
        let [platformWallet] = await tx
          .select()
          .from(platformBalances)
          .for("update")
          .limit(1);

        if (!platformWallet) {
          const [newPlatformWallet] = await tx
            .insert(platformBalances)
            .values({
              shippingBalance: 0,
              commissionBalance: 0,
            })
            .returning();

          platformWallet = newPlatformWallet;
        }

        await tx
          .update(platformBalances)
          .set({
            shippingBalance: platformWallet.shippingBalance + amount,
            updatedAt: new Date(),
          })
          .where(eq(platformBalances.id, platformWallet.id));

        await tx.insert(transactions).values({
          type: "platform_delivery_revenue",
          amount: amount,
          gateway: "simulation",
          status: "success",
        });
      });

      logger.info(
        "billing-service",
        "Platform shipping revenues successfully settled to platform balance pool",
        { amount },
      );
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Failed to route delivery revenues to platform wallet balance",
        { error: error.message, amount },
      );
      throw error;
    }
  }

  /**
   * Safe and atomic transfer of order commission fees to the platform's immutable balance pool
   */
  async releasePlatformCommissionFunds(amount: number): Promise<void> {
    if (amount <= 0) return;

    try {
      await db.transaction(async (tx) => {
        let [platformWallet] = await tx
          .select()
          .from(platformBalances)
          .for("update")
          .limit(1);

        if (!platformWallet) {
          const [newPlatformWallet] = await tx
            .insert(platformBalances)
            .values({
              shippingBalance: 0,
              commissionBalance: 0,
            })
            .returning();

          platformWallet = newPlatformWallet;
        }

        await tx
          .update(platformBalances)
          .set({
            commissionBalance: platformWallet.commissionBalance + amount,
            updatedAt: new Date(),
          })
          .where(eq(platformBalances.id, platformWallet.id));

        await tx.insert(transactions).values({
          type: "platform_commission_revenue",
          amount: amount,
          gateway: "simulation",
          status: "success",
        });
      });

      logger.info(
        "billing-service",
        "Platform commission fees successfully settled to platform balance pool",
        { amount },
      );
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Failed to route commission fees to platform wallet balance",
        { error: error.message, amount },
      );
      throw error;
    }
  }

  /**
   * Drop held funds back to customer account vectors on cancellation
   */
  async reverseVendorFunds(vendorId: string, amount: number): Promise<void> {
    try {
      await db.transaction(async (tx) => {
        const [wallet] = await tx
          .select()
          .from(vendorBalances)
          .where(eq(vendorBalances.vendorId, vendorId))
          .for("update")
          .limit(1);

        if (!wallet) return;

        await tx
          .update(vendorBalances)
          .set({
            heldBalance: Math.max(0, wallet.heldBalance - amount),
            updatedAt: new Date(),
          })
          .where(eq(vendorBalances.vendorId, vendorId));
      });

      logger.info(
        "billing-service",
        "Vendor escrow hold successfully reversed due to context termination",
        { vendorId, amount },
      );
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Failed to reverse active vendor escrow hold",
        { error: error.message, vendorId },
      );
      throw error;
    }
  }

  /**
   * Cancel an open invoice by its primary ID
   */
  async cancelInvoiceByOrderId(invoiceId: string): Promise<void> {
    try {
      await db
        .update(invoices)
        .set({ status: "failed", updatedAt: new Date() })
        .where(eq(invoices.id, invoiceId));

      logger.info("billing-service", "Invoice status marked as failed", {
        invoiceId,
      });
    } catch (error: any) {
      logger.error("billing-service", "Failed to cancel invoice by ID", {
        error: error.message,
        invoiceId,
      });
      throw error;
    }
  }

  /**
   * Safe absolute balance check with withdrawal capabilities for vendors.
   */
  async payoutVendor(vendorId: string, amount: number): Promise<any> {
    if (amount <= 0) {
      throw new Error("Payout withdrawal amount must be greater than zero");
    }

    let pendingTransactionId: string | undefined = undefined;
    let finalWalletState: any;

    try {
      finalWalletState = await db.transaction(async (tx) => {
        const [wallet] = await tx
          .select()
          .from(vendorBalances)
          .where(eq(vendorBalances.vendorId, vendorId))
          .for("update")
          .limit(1);

        if (!wallet || wallet.balance < amount) {
          throw new Error(
            `Insufficient accessible balance to complete payout withdrawal for vendor: ${vendorId}`,
          );
        }

        const [updatedWallet] = await tx
          .update(vendorBalances)
          .set({
            balance: wallet.balance - amount,
            updatedAt: new Date(),
          })
          .where(eq(vendorBalances.vendorId, vendorId))
          .returning();

        const [insertedTx] = await tx
          .insert(transactions)
          .values({
            type: "payout",
            amount: amount,
            gateway: "yookassa_sandbox",
            status: "pending",
          })
          .returning();

        pendingTransactionId = insertedTx.id;
        return updatedWallet;
      });

      logger.info(
        "billing-service",
        "Payout transaction initialized with PENDING status",
        {
          vendorId,
          amount,
          transactionId: pendingTransactionId,
        },
      );

      setImmediate(async () => {
        if (!pendingTransactionId) {
          logger.error(
            "billing-service",
            "Critical failure: pendingTransactionId was not generated properly",
          );
          return;
        }

        const txId: string = pendingTransactionId;

        try {
          logger.info(
            "billing-service",
            "Dispatching payout request to YooKassa Sandbox API...",
            {
              transactionId: txId,
            },
          );

          await new Promise((resolve) => setTimeout(resolve, 1500));

          const gatewaySuccess = true;

          if (gatewaySuccess) {
            await db
              .update(transactions)
              .set({ status: "success" })
              .where(eq(transactions.id, txId));

            logger.info(
              "billing-service",
              "YooKassa Sandbox confirmed payout execution. Status set to SUCCESS",
              {
                transactionId: txId,
                vendorId,
              },
            );
          } else {
            throw new Error(
              "YooKassa Sandbox rejected the destination bank card account transaction parameters",
            );
          }
        } catch (gatewayError: any) {
          logger.error(
            "billing-service",
            "Gateway payment transfer failed. Initiating atomic compensation rollback...",
            {
              transactionId: txId,
              error: gatewayError.message,
            },
          );

          try {
            await db.transaction(async (tx) => {
              const [wallet] = await tx
                .select()
                .from(vendorBalances)
                .where(eq(vendorBalances.vendorId, vendorId))
                .for("update")
                .limit(1);

              if (wallet) {
                await tx
                  .update(vendorBalances)
                  .set({
                    balance: wallet.balance + amount,
                    updatedAt: new Date(),
                  })
                  .where(eq(vendorBalances.vendorId, vendorId));
              }

              await tx
                .update(transactions)
                .set({ status: "failed" })
                .where(eq(transactions.id, txId));
            });

            logger.info(
              "billing-service",
              "Compensation successful: funds restored to vendor balance, tx marked as FAILED",
              {
                transactionId: txId,
                vendorId,
              },
            );
          } catch (rollbackFatalError: any) {
            logger.error(
              "billing-service",
              "CRITICAL ERROR: Payout compensation pipeline crashed. Data split detected!",
              {
                transactionId: txId,
                error: rollbackFatalError.message,
              },
            );
          }
        }
      });

      return finalWalletState;
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Vendor payout operation execution failed at initialization phase",
        { error: error.message, vendorId },
      );
      throw error;
    }
  }
}

export const billingService = new BillingService();
