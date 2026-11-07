export const OrderStatus = {
  PENDING: "pending",
  PAYMENT_PENDING: "payment_pending",
  PAID: "paid",
  CONFIRMED: "confirmed",
  SHIPPED: "shipped",
  DELIVERED: "delivered",
  CANCELLED: "cancelled",
} as const;

export type OrderStatusType = (typeof OrderStatus)[keyof typeof OrderStatus];

export const VALID_ORDER_STATUSES: string[] = Object.values(OrderStatus);
