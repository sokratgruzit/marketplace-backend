import { Request, Response } from "express";
import { usersService } from "./users.service";
import { logger } from "../../shared/logger";

export class UsersController {
  /**
   * HTTP-обработчик регистрации пользователя
   */
  async register(req: Request, res: Response): Promise<any> {
    try {
      const { email, password, name, role } = req.body;

      // Базовая валидация входящих данных
      if (!email || !password || !name) {
        return res
          .status(400)
          .json({ error: "Missing required fields: email, password, name" });
      }

      const result = await usersService.register(email, password, name, role);
      return res.status(201).json(result);
    } catch (error: any) {
      logger.error("users-controller", "Registration request failed", {
        error: error.message,
      });
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик входа (аутентификации)
   */
  async login(req: Request, res: Response): Promise<any> {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ error: "Missing email or password" });
      }

      const result = await usersService.login(email, password);
      return res.status(200).json(result);
    } catch (error: any) {
      logger.error("users-controller", "Login request failed", {
        error: error.message,
      });
      return res.status(401).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик запроса ссылки на сброс пароля
   */
  async forgotPassword(req: Request, res: Response): Promise<any> {
    try {
      const { email } = req.body;

      if (!email) {
        return res.status(400).json({ error: "Missing required field: email" });
      }

      await usersService.requestPasswordReset(email);

      // Возвращаем 200 в любом случае ради предотвращения User Enumeration атак
      return res.status(200).json({
        success: true,
        message:
          "If the email is registered, a password reset token has been dispatched.",
      });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Forgot password block failure execution",
        {
          error: error.message,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * HTTP-обработчик применения нового пароля по токену
   */
  async resetPassword(req: Request, res: Response): Promise<any> {
    try {
      const { token, password } = req.body;

      if (!token || !password) {
        return res
          .status(400)
          .json({ error: "Missing required fields: token, password" });
      }

      await usersService.resetPassword(token, password);
      return res
        .status(200)
        .json({
          success: true,
          message: "Password has been successfully updated.",
        });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Reset password application process dropped",
        {
          error: error.message,
        },
      );
      return res.status(400).json({ error: error.message });
    }
  }
}

export const usersController = new UsersController();
