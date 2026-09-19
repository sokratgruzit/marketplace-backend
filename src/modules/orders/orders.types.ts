// Pure TypeScript - Drizzle CLI will completely ignore this file
export const OrderStatus = {
  PENDING: "pending",
  PAID: "paid",
  CONFIRMED: "confirmed",
  SHIPPED: "shipped",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
} as const;

export type OrderStatusType = (typeof OrderStatus)[keyof typeof OrderStatus];

export const VALID_ORDER_STATUSES: string[] = Object.values(OrderStatus);
