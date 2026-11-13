import { sql, eq, desc, and, lt, inArray } from "drizzle-orm";
import { db } from "../../config/database";
import { users } from "../users/users.schema";
import { products, categories } from "../catalog/catalog.schema";
import { inventories } from "../inventory/inventory.schema";
import { orders } from "../orders/orders.schema";
import { vendorBalances, platformBalances } from "../billing/billing.schema";
import { disputes } from "../disputes/disputes.schema";
import { notificationLogs } from "../notifications/notifications.schema";

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export class MonitoringService {
  async getPlatformOverview() {
    const dbStart = performance.now();
    await db.execute(sql`SELECT 1`);
    const dbLatencyMs = Math.round((performance.now() - dbStart) * 100) / 100;

    const usersByRole = await safe(
      () =>
        db
          .select({ role: users.role, count: sql<number>`count(*)::int` })
          .from(users)
          .groupBy(users.role),
      [],
    );

    const catalogStats = await safe(
      () =>
        db
          .select({
            totalProducts: sql<number>`count(*)::int`,
            outOfStockProducts: sql<number>`count(*) filter (where ${products.availableStock} = 0)::int`,
          })
          .from(products),
      [{ totalProducts: 0, outOfStockProducts: 0 }],
    );

    const categoriesCount = await safe(
      () => db.select({ count: sql<number>`count(*)::int` }).from(categories),
      [{ count: 0 }],
    );

    const inventoryStats = await safe(
      () =>
        db
          .select({
            totalPhysicalStock: sql<number>`coalesce(sum(${inventories.stock}), 0)::int`,
            totalReservedStock: sql<number>`coalesce(sum(${inventories.reserved}), 0)::int`,
          })
          .from(inventories),
      [{ totalPhysicalStock: 0, totalReservedStock: 0 }],
    );

    const ordersByStatus = await safe(
      () =>
        db
          .select({
            status: orders.status,
            count: sql<number>`count(*)::int`,
            gmvCents: sql<number>`coalesce(sum(${orders.totalPrice}), 0)::bigint`,
          })
          .from(orders)
          .groupBy(orders.status),
      [],
    );

    const platformWallet = await safe(
      () => db.select().from(platformBalances).limit(1),
      [],
    );

    const vendorsWalletStats = await safe(
      () =>
        db
          .select({
            totalAvailableCents: sql<number>`coalesce(sum(${vendorBalances.balance}), 0)::bigint`,
            totalHeldCents: sql<number>`coalesce(sum(${vendorBalances.heldBalance}), 0)::bigint`,
          })
          .from(vendorBalances),
      [{ totalAvailableCents: 0, totalHeldCents: 0 }],
    );

    const openDisputesRes = await safe(
      () =>
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(disputes)
          .where(inArray(disputes.status, ["opened", "under_review"])),
      [{ count: 0 }],
    );

    const failedNotifRes = await safe(
      () =>
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(notificationLogs)
          .where(eq(notificationLogs.status, "failed")),
      [{ count: 0 }],
    );

    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);
    const fortyEightHoursAgo = new Date(Date.now() - 48 * 60 * 60 * 1000);

    const stuckPendingOrders = await safe(
      () =>
        db
          .select({
            id: orders.id,
            status: orders.status,
            totalPrice: orders.totalPrice,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .where(
            and(
              eq(orders.status, "pending"),
              lt(orders.createdAt, fifteenMinutesAgo),
            ),
          )
          .orderBy(desc(orders.createdAt))
          .limit(10),
      [],
    );

    const overdueShipmentOrders = await safe(
      () =>
        db
          .select({
            id: orders.id,
            status: orders.status,
            totalPrice: orders.totalPrice,
            updatedAt: orders.updatedAt,
          })
          .from(orders)
          .where(
            and(
              inArray(orders.status, ["paid", "confirmed"]),
              lt(orders.updatedAt, fortyEightHoursAgo),
            ),
          )
          .orderBy(desc(orders.updatedAt))
          .limit(10),
      [],
    );

    const recentOrders = await safe(
      () =>
        db
          .select({
            id: orders.id,
            userId: orders.userId,
            status: orders.status,
            totalPrice: orders.totalPrice,
            shippingCost: orders.shippingCost,
            finalAmount: orders.finalAmount,
            trackingNumber: orders.trackingNumber,
            createdAt: orders.createdAt,
          })
          .from(orders)
          .orderBy(desc(orders.createdAt))
          .limit(10),
      [],
    );

    const recentFailedNotifications = await safe(
      () =>
        db
          .select({
            id: notificationLogs.id,
            channel: notificationLogs.channel,
            recipient: notificationLogs.recipient,
            title: notificationLogs.title,
            errorMessage: notificationLogs.errorMessage,
            createdAt: notificationLogs.createdAt,
          })
          .from(notificationLogs)
          .where(eq(notificationLogs.status, "failed"))
          .orderBy(desc(notificationLogs.createdAt))
          .limit(5),
      [],
    );

    const memory = process.memoryUsage();
    const roleMap: Record<string, number> = {
      customer: 0,
      vendor: 0,
      admin: 0,
    };
    for (const r of usersByRole) {
      roleMap[r.role] = r.count;
    }

    let totalOrders = 0;
    let paidGmvCents = 0;
    for (const r of ordersByStatus) {
      totalOrders += r.count;
      if (r.status !== "cancelled" && r.status !== "pending") {
        paidGmvCents += Number(r.gmvCents || 0);
      }
    }

    const [catRow] = catalogStats;
    const [countCatRow] = categoriesCount;
    const [invRow] = inventoryStats;
    const [walletRow] = platformWallet;
    const [vendorWalletRow] = vendorsWalletStats;
    const [disputesRow] = openDisputesRes;
    const [notifRow] = failedNotifRes;

    return {
      timestamp: new Date().toISOString(),
      infrastructure: {
        status: "healthy",
        uptimeSeconds: Math.floor(process.uptime()),
        nodeVersion: process.version,
        environment: process.env.NODE_ENV || "development",
        database: { status: "connected", latencyMs: dbLatencyMs },
        memory: {
          rssMb: Math.round(memory.rss / 1024 / 1024),
          heapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
          heapTotalMb: Math.round(memory.heapTotal / 1024 / 1024),
        },
      },
      users: {
        total: roleMap.customer + roleMap.vendor + roleMap.admin,
        customers: roleMap.customer,
        vendors: roleMap.vendor,
        admins: roleMap.admin,
      },
      catalog: {
        totalProducts: catRow?.totalProducts ?? 0,
        outOfStockProducts: catRow?.outOfStockProducts ?? 0,
        totalCategories: countCatRow?.count ?? 0,
        totalPhysicalStock: invRow?.totalPhysicalStock ?? 0,
        totalReservedStock: invRow?.totalReservedStock ?? 0,
      },
      orders: {
        total: totalOrders,
        byStatus: {},
        paidGmvCents,
        recent: recentOrders,
      },
      finance: {
        platformCommissionCents: walletRow?.commissionBalance ?? 0,
        platformShippingCents: walletRow?.shippingBalance ?? 0,
        vendorsAvailableCents: Number(
          vendorWalletRow?.totalAvailableCents ?? 0,
        ),
        vendorsHeldCents: Number(vendorWalletRow?.totalHeldCents ?? 0),
        transactionsByStatus: {},
      },
      operations: {
        openDisputesCount: disputesRow?.count ?? 0,
        disputesByStatus: {},
        notificationsByStatus: {
          failed: notifRow?.count ?? 0,
        },
        alerts: {
          stuckPendingOrders,
          overdueShipmentOrders,
          recentFailedNotifications,
        },
      },
    };
  }
}

export const monitoringService = new MonitoringService();
