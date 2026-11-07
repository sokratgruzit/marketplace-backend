// 1. Строго разграничиваем доступные единицы измерения по физическим категориям
type FinanceUnit = "CENTS" | "RUB";
type DimensionUnit = "MM" | "CM" | "M";
type WeightUnit = "GRAMS" | "KG";

// Универсальный тип для всех поддерживаемых единиц
type AllUnits = FinanceUnit | DimensionUnit | WeightUnit;

// 2. Декларативная матрица коэффициентов перевода (базовые математические веса)
const CONVERSION_FACTORS: Record<string, number> = {
  // Финансы
  "CENTS->RUB": 0.01,
  "RUB->CENTS": 100,
  "RUB->RUB": 1,
  "CENTS->CENTS": 1,

  // Габариты
  "MM->CM": 0.1,
  "CM->MM": 10,
  "MM->M": 0.001,
  "M->MM": 1000,
  "CM->M": 0.01,
  "M->KH": 100,
  "MM->MM": 1,
  "CM->CM": 1,
  "M->M": 1,

  // Вес
  "GRAMS->KG": 0.001,
  "KG->GRAMS": 1000,
  "GRAMS->GRAMS": 1,
  "KG->KG": 1,
};

/**
 * Высокопроизводительная утилита конвертации единиц измерения для адаптеров логистики и биллинга.
 * Исключает хардкод математических операций и изолирует бизнес-логику от капризов внешних API.
 */
export function convert(value: number) {
  return {
    from: <F extends AllUnits>(fromUnit: F) => {
      return {
        to: (
          toUnit: F extends FinanceUnit
            ? FinanceUnit
            : F extends DimensionUnit
              ? DimensionUnit
              : WeightUnit,
        ): number => {
          const pairKey = `${fromUnit}->${toUnit}`;
          const factor = CONVERSION_FACTORS[pairKey];

          if (factor === undefined) {
            throw new Error(
              `Критическая ошибка архитектуры: Недопустимая пара конвертации единиц измерения [${pairKey}]`,
            );
          }

          return value * factor;
        },
      };
    },
  };
}
