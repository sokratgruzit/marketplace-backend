import { eq } from "drizzle-orm";
import { db } from "../../config/database";
import {
  invoices,
  transactions,
  vendorBalances,
  vendorInvoiceSplits,
} from "./billing.schema";
import { logger } from "../../shared/logger";
import { sagaProcesses } from "../saga/saga.schema";
import { orderSagaQueue } from "../saga/saga.queue";
import { OrderSagaStep, OrderSagaPayload } from "../saga/saga.types";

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
    splits: InvoiceSplitInput[], // Добавили четвертый аргумент для изоляции данных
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
   * Process and simulate payment execution for an invoice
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

        // 1. Update invoice status
        const [updatedInvoice] = await tx
          .update(invoices)
          .set({ status: "paid", updatedAt: new Date() })
          .where(eq(invoices.id, invoiceId))
          .returning();

        // 2. Audit the ledger movement into transactions table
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

      logger.info("billing-service", "Invoice processed and paid", {
        invoiceId: result.id,
        orderId: result.orderId,
      });

      // =======================================================================
      // ВНЕДРЕНИЕ САГИ: Передаем управление воркеру для финализации заказа
      // =======================================================================
      const [associatedSaga] = await db
        .select()
        .from(sagaProcesses)
        .where(eq(sagaProcesses.orderId, result.orderId))
        .limit(1);

      if (associatedSaga) {
        // Приводим payload типа unknown к строгому интерфейсу для BullMQ
        const sagaPayload = associatedSaga.payload as OrderSagaPayload;

        // Двигаем шаг саги в ожидание обработки платежа воркером
        await db
          .update(sagaProcesses)
          .set({
            currentStep: OrderSagaStep.PAYMENT_PENDING,
            updatedAt: new Date(),
          })
          .where(eq(sagaProcesses.id, associatedSaga.id));

        // Мгновенно будим воркер BullMQ через Redis для начисления денег и списания склада
        await orderSagaQueue.add(
          `order-payment-confirmation-${result.orderId}`,
          sagaPayload,
          { jobId: associatedSaga.id },
        );

        logger.info(
          "billing-service",
          "Saga execution context successfully advanced to payment processing",
          {
            orderId: result.orderId,
            sagaId: associatedSaga.id,
          },
        );
      }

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
        // 1. Получаем массив результатов без деструктуризации []
        const rows = await tx
          .select()
          .from(vendorBalances)
          .where(eq(vendorBalances.vendorId, vendorId))
          .limit(1);

        // 2. Жесткая проверка: если массив пустой — делаем INSERT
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
          // Если запись есть — берем первый элемент и обновляем его
          const wallet = rows[0];
          await tx
            .update(vendorBalances)
            .set({
              heldBalance: wallet.heldBalance + amount,
              updatedAt: new Date(),
            })
            .where(eq(vendorBalances.vendorId, vendorId))
            .returning();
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
   * Safe absolute balance check with withdrawal capabilities for vendors
   */
  async payoutVendor(vendorId: string, amount: number): Promise<any> {
    if (amount <= 0) {
      throw new Error("Payout withdrawal amount must be greater than zero");
    }

    try {
      const payoutResult = await db.transaction(async (tx) => {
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

        // Audit the withdrawal log entry
        await tx.insert(transactions).values({
          type: "payout",
          amount: amount,
          gateway: "simulation",
          status: "success",
        });

        return updatedWallet;
      });

      logger.info("billing-service", "Vendor payout processed successfully", {
        vendorId,
        amount,
      });
      return payoutResult;
    } catch (error: any) {
      logger.error(
        "billing-service",
        "Vendor payout operation execution failed",
        { error: error.message, vendorId },
      );
      throw error;
    }
  }
}

export const billingService = new BillingService();
