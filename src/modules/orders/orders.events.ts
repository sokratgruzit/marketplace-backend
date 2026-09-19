// import { eventBus } from "../../shared/event-bus";
// import { ordersService } from "./orders.service";
// import { logger } from "../../shared/logger";

// /**
//  * Initializes all integration event subscriptions for the Orders module
//  */
// export function initOrdersEvents(): void {
//   // Слушаем событие от модуля инвентаря о нехватке товара
//   eventBus.subscribe("inventory.reservation_failed", async (event) => {
//     const { orderId } = event.payload;
//     logger.warn(
//       "orders-events",
//       "Received inventory.reservation_failed event. Auto-cancelling order due to stock shortage...",
//       { orderId },
//     );

//     try {
//       // Вызываем отмену заказа со специальным маркером 'system' вместо ID юзера
//       await ordersService.cancelOrder(orderId, "system_compensation");
//     } catch (error: any) {
//       logger.error(
//         "orders-events",
//         "Failed to automatically compensate and cancel order upon inventory shortage",
//         { orderId, error: error.message },
//       );
//       throw error;
//     }
//   });

//   logger.info(
//     "orders-events",
//     "Orders module integration event subscribers successfully registered",
//   );
// }
