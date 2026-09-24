import { logger } from "../../../shared/logger";

export interface IShippingPhysicalItem {
  productId: string;
  weight: number; // в граммах
  length: number; // в мм
  width: number; // в мм
  height: number; // в мм
  isFragile: boolean;
  quantity: number;
}

/**
 * Структура JSON-адреса, которую мы сохраняем в базе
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

interface IGenerateShippingUrlArgs {
  items: IShippingPhysicalItem[];
  pickupAddress: IStructuredAddress; // Адрес мастера (откуда)
  shippingAddress: IStructuredAddress; // Адрес клиента (куда)
  totalPrice: number; // Общая стоимость товаров в копейках (для sumin)
}

/**
 * Генерирует финальный URL для тарификатора Почты России со всеми динамическими параметрами
 */
export function generatePochtaRuUrl({
  items,
  pickupAddress,
  shippingAddress,
  totalPrice,
}: IGenerateShippingUrlArgs): string {
  // 1. Считаем суммарный вес
  const totalWeight = items.reduce(
    (sum, item) => sum + item.weight * item.quantity,
    0,
  );

  // 2. Ищем максимальные габариты и хрупкость для коробки
  let maxLength = 0;
  let maxWidth = 0;
  let maxHeight = 0;
  let hasFragileItems = false;

  for (const item of items) {
    if (item.length > maxLength) maxLength = item.length;
    if (item.width > maxWidth) maxWidth = item.width;
    if (item.height > maxHeight) maxHeight = item.height;
    if (item.isFragile) hasFragileItems = true;
  }

  // 3. Матчинг packId
  let packId = 10;
  if (
    maxLength <= 200 &&
    maxWidth <= 150 &&
    maxHeight <= 50 &&
    totalWeight <= 500
  ) {
    packId = hasFragileItems ? 12 : 11;
  } else if (
    maxLength <= 300 &&
    maxWidth <= 200 &&
    maxHeight <= 150 &&
    totalWeight <= 2000
  ) {
    packId = hasFragileItems ? 12 : 10;
  } else if (
    maxLength <= 400 &&
    maxWidth <= 300 &&
    maxHeight <= 200 &&
    totalWeight <= 5000
  ) {
    packId = hasFragileItems ? 22 : 20;
  } else if (
    maxLength <= 600 &&
    maxWidth <= 400 &&
    maxHeight <= 400 &&
    totalWeight <= 20000
  ) {
    packId = 30;
  } else {
    packId = 40;
  }

  // 4. Формируем текущую дату (YYYYMMDD) и время (HHMMSS) на момент расчета
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, ""); // "20260920"
  const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, ""); // "113600"

  // 5. Выдергиваем индексы из структурированных объектов адресов
  const fromIndex = pickupAddress.postalCode;
  const toIndex = shippingAddress.postalCode;

  // Константы тарифа со скриншота (Посылка стандарт, внутреннее отправление)
  const mailType = 27;
  const mailCtg = 3;
  const directCtg = 1;
  const postmark = 60129542144;
  const service = 59;
  const backTo = fromIndex;

  // 6. Собираем идеальный URL
  const url = `https://tariff.pochta.ru/v2/calculate/tariff?json&mailtype=${mailType}&mailctg=${mailCtg}&directctg=${directCtg}&weight=${totalWeight}&sumin=${totalPrice}&date=${dateStr}&time=${timeStr}&postmark=${postmark}&service=${service}&pack=${packId}&from=${fromIndex}&to=${toIndex}&return=${backTo}`;

  logger.info("saga-shipping", "Generated Russian Post tariff URL", {
    fromIndex,
    toIndex,
    totalWeight,
    packId,
    url,
  });

  return url;
}
