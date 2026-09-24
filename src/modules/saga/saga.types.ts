/**
 * Глобальный технический статус процесса в очереди BullMQ
 */
export enum SagaStatus {
  PENDING = "pending",
  PROCESSING = "processing",
  COMPLETED = "completed",
  FAILED = "failed",
}

/**
 * Исчерпывающий набор изолированных бизнес-шагов для Саги (Checkout Machine)
 */
export enum OrderSagaStep {
  RESERVE_STOCK = "reserve_stock", // Шаг 1: Бронирование товара на складе
  ISSUE_INVOICE = "issue_invoice", // Шаг 2: Автоматическая генерация инвойса в биллинге
  PAYMENT_PENDING = "payment_pending", // Шаг 3: Ожидание оплаты от клиента (Postman/Клиент)
  CONFIRMED = "confirmed", // Финал: Списание подтверждено, холды вендоров зафиксированы
  CANCELLED = "cancelled", // Откат: Возврат остатков и аннулирование инвойса
  FAILED = "failed", // Авария: Критический сбой базы данных или инфраструктуры
}

/**
 * Строгая структура JSON-адреса, хранящаяся в базе данных маркетплейса
 */
export interface IStructuredAddress {
  postalCode: string;
  country: string;
  region: string;
  city: string;
  street: string;
  house: string;
  block?: string;
  flat?: string;
  formattedAddress: string;
}

/**
 * Структура контекста данных, которые Сага хранит в оперативной памяти Redis и JSONB
 */
export interface OrderSagaPayload {
  orderId: string;
  userId: string;
  totalPrice: number; // Изначальная стоимость товаров в центах/копейках без доставки

  // ИСПРАВЛЕНИЕ: Перевели адреса со строки на строгий структурированный тип
  shippingAddress: IStructuredAddress;
  pickupAddress: IStructuredAddress;

  items: {
    productId: string;
    vendorId: string;
    price: number;
    quantity: number;

    // ИСПРАВЛЕНИЕ: Добавили физические параметры товара для расчета доставки
    weight: number;
    length: number;
    width: number;
    height: number;
    isFragile: boolean;
  }[];
  invoiceId?: string; // Заполняется воркером автоматически на шаге ISSUE_INVOICE
}
