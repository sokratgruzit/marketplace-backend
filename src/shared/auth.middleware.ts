import { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import { logger } from "./logger";
import { UserPayload } from "../types/express";

const JWT_SECRET = process.env.JWT_SECRET || "fallback_secret";

/**
 * Мидлвар для проверки JWT-токена и аутентификации пользователя
 */
export const authenticateJWT = (
  req: Request,
  res: Response,
  next: NextFunction,
): any => {
  const authHeader = req.headers.authorization;

  // 1. Проверяем наличие заголовка Authorization и префикса Bearer
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    logger.warn("auth-middleware", "Access denied: No token provided");
    return res.status(401).json({ error: "Access denied: Unauthorized" });
  }

  // 2. Вырезаем чистый токен
  const token = authHeader.split(" ")[1];

  try {
    // 3. Расшифровываем и валидируем JWT
    const decoded = jwt.verify(token, JWT_SECRET) as UserPayload;

    // 4. Прикрепляем данные пользователя к объекту запроса для следующих обработчиков
    req.user = {
      id: decoded.id,
      email: decoded.email,
      role: decoded.role,
    };

    // Передаем управление дальше по пайплайну Express
    return next();
  } catch (error: any) {
    logger.error("auth-middleware", "Token verification failed", {
      error: error.message,
    });
    return res
      .status(403)
      .json({ error: "Forbidden: Invalid or expired token" });
  }
};
