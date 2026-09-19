import pino from "pino";

// Создаем экземпляр логгера с базовыми настройками для продакшена
const pinoLogger = pino({
  // Задаем базовые уровни логирования (можем менять через переменные окружения)
  level: process.env.LOG_LEVEL || "info",

  // Формат вывода: Pino по умолчанию выводит чистейший структурированный JSON
  formatters: {
    level: (label) => {
      return { level: label.toUpperCase() };
    },
  },

  // Включаем вывод метки времени в формате ISO
  timestamp: pino.stdTimeFunctions.isoTime,
});

// Обертка (Класс) для сохранения нашей архитектурной структуры и типизации
class AppLogger {
  private static instance: AppLogger;

  private constructor() {}

  public static getInstance(): AppLogger {
    if (!AppLogger.instance) {
      AppLogger.instance = new AppLogger();
    }
    return AppLogger.instance;
  }

  // Метод для стандартных логов
  public info(
    module: string,
    message: string,
    context?: Record<string, any>,
  ): void {
    pinoLogger.info({ module, ...context }, message);
  }

  // Метод для предупреждений
  public warn(
    module: string,
    message: string,
    context?: Record<string, any>,
  ): void {
    pinoLogger.warn({ module, ...context }, message);
  }

  // Метод для критических ошибок
  public error(
    module: string,
    message: string,
    context?: Record<string, any>,
  ): void {
    pinoLogger.error({ module, ...context }, message);
  }
}

export const logger = AppLogger.getInstance();
