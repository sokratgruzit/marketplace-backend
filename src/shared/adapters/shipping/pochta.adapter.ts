import { logger } from "../../../shared/logger";
import { convert } from "../../utils/converter"; // Импортируем нашу универсальную утилиту

export interface IShippingPhysicalItem {
  productId: string;
  weight: number; // в граммах (остается без изменений, так как Почта РФ принимает граммы)
  length: number; // в мм (внутренний стандарт бэкенда)
  width: number; // в мм (внутренний стандарт бэкенда)
  height: number; // в мм (внутренний стандарт бэкенда)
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
  // 1. Считаем суммарный вес (в граммах — полностью устраивает API Почты)
  const totalWeight = items.reduce(
    (sum, item) => sum + item.weight * item.quantity,
    0,
  );

  // 2. Ищем максимальные габариты (в мм) и хрупкость для коробки
  let maxLengthInMm = 0;
  let maxWidthInMm = 0;
  let maxHeightInMm = 0;
  let hasFragileItems = false;

  for (const item of items) {
    if (item.length > maxLengthInMm) maxLengthInMm = item.length;
    if (item.width > maxWidthInMm) maxWidthInMm = item.width;
    if (item.height > maxHeightInMm) maxHeightInMm = item.height;
    if (item.isFragile) hasFragileItems = true;
  }

  // Специфический шаг адаптера: Безопасно переводим миллиметры из базы в сантиметры для матчинга packId Почты
  const maxLength = convert(maxLengthInMm).from("MM").to("CM");
  const maxWidth = convert(maxWidthInMm).from("MM").to("CM");
  const maxHeight = convert(maxHeightInMm).from("MM").to("CM");

  // 3. Матчинг packId (теперь сравнение идет корректно: сантиметры с сантиметрами)
  let packId = 10;
  if (
    maxLength <= 20 &&
    maxWidth <= 15 &&
    maxHeight <= 5 &&
    totalWeight <= 500
  ) {
    packId = hasFragileItems ? 12 : 11;
  } else if (
    maxLength <= 30 &&
    maxWidth <= 20 &&
    maxHeight <= 15 &&
    totalWeight <= 2000
  ) {
    packId = hasFragileItems ? 12 : 10;
  } else if (
    maxLength <= 40 &&
    maxWidth <= 30 &&
    maxHeight <= 20 &&
    totalWeight <= 5000
  ) {
    packId = hasFragileItems ? 22 : 20;
  } else if (
    maxLength <= 60 &&
    maxWidth <= 40 &&
    maxHeight <= 40 &&
    totalWeight <= 20000
  ) {
    packId = 30;
  } else {
    packId = 40;
  }

  console.log("pochta", items);

  // 4. Формируем текущую дату (YYYYMMDD) и время (HHMMSS) на момент расчета
  const now = new Date();
  const dateStr = now.toISOString().slice(0, 10).replace(/-/g, ""); // "20260920"
  const timeStr = now.toTimeString().slice(0, 8).replace(/:/g, ""); // "113600"

  // 5. Выдергиваем индексы из структурированных объектов адресов (Строго ваш оригинал)
  const fromIndex = pickupAddress.postalCode;
  const toIndex = shippingAddress.postalCode;

  // Константы тарифа (Посылка стандарт, внутреннее отправление)
  const mailType = 27;
  const mailCtg = 3;
  const directCtg = 1;
  const postmark = 60129542144;
  const service = 59;
  const backTo = fromIndex;

  // Специфический шаг адаптера: Переводим копейки из базы в рубли, защищая sumin от переполнения лимитов ценности Почты РФ
  const totalPriceInRubles = convert(totalPrice).from("CENTS").to("RUB");

  // 6. Собираем идеальный URL с трансформированными величинами
  const url = `https://tariff.pochta.ru/v2/calculate/tariff?json&mailtype=${mailType}&mailctg=${mailCtg}&directctg=${directCtg}&weight=${totalWeight}&sumin=${totalPriceInRubles}&date=${dateStr}&time=${timeStr}&postmark=${postmark}&service=${service}&pack=${packId}&from=${fromIndex}&to=${toIndex}&return=${backTo}`;

  logger.info("saga-shipping", "Generated Russian Post tariff URL", {
    fromIndex,
    toIndex,
    totalWeight,
    packId,
    url,
  });

  return url;
}
