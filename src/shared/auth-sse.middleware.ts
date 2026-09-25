import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { logger } from "./logger"; // Твой AppLogger
import { UserPayload } from "../types/express"; // Твой системный тип

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

/**
 * Изолированный системный middleware для авторизации Server-Sent Events (SSE) стрима.
 * Позволяет нативному браузерному EventSource передавать токен через URL Query (?token=XYZ)
 */
export const authorizeSSE = (
  req: Request,
  res: Response,
  next: NextFunction,
): any => {
  let token = req.query.token as string | undefined;

  // Резервный случай: если фронтенд использует кастомный клиент, умеющий слать стандартные заголовки
  if (
    !token &&
    req.headers.authorization &&
    req.headers.authorization.startsWith("Bearer ")
  ) {
    token = req.headers.authorization.split(" ")[1]; // Исправлено: берем строго индекс 1
  }

  // Если токена нет ни в Query, ни в Headers — рубим соединение
  if (!token) {
    logger.warn("auth-sse-middleware", "Access denied: No SSE token provided");
    return res.status(401).json({ error: "Access denied: Unauthorized" });
  }

  try {
    // Валидируем токен по твоему продакшен-стандарту
    const decoded = jwt.verify(token, JWT_SECRET) as UserPayload;

    // Прикрепляем данные пользователя к объекту запроса, строго соблюдая интерфейс UserPayload
    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: decoded.role,
    };

    return next();
  } catch (error: any) {
    logger.error("auth-sse-middleware", "SSE token verification failed", {
      error: error.message,
    });
    return res
      .status(403)
      .json({ error: "Forbidden: Invalid or expired token" });
  }
};
