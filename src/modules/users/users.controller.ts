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
      return res.status(200).json({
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
  /**
   * HTTP-обработчик обновления полей профиля (Имя, Аватар, Описание магазина вендора)
   */
  async updateProfile(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User context missing" });
    }

    try {
      const { name, avatarUrl, description } = req.body;
      const updatedUser = await usersService.updateProfile(userId, {
        name,
        avatarUrl,
        description,
      });

      return res.status(200).json({
        success: true,
        message: "Profile metadata synchronized successfully",
        data: {
          id: updatedUser.id,
          name: updatedUser.name,
          avatarUrl: updatedUser.avatarUrl,
          description: updatedUser.description,
          role: updatedUser.role,
        },
      });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Profile patch update sequence rejected",
        { userId, error: error.message },
      );
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик добавления структурированного адреса доставки
   */
  async addAddress(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User context missing" });
    }

    try {
      const {
        title,
        postalCode,
        country,
        region,
        city,
        street,
        house,
        flat,
        formattedAddress,
        isDefault,
      } = req.body;

      if (!postalCode || !region || !city || !street || !house) {
        return res.status(400).json({
          error:
            "Bad Request: Missing required address fields (postalCode, region, city, street, house)",
        });
      }

      const address = await usersService.addAddress(userId, {
        title,
        postalCode,
        country,
        region,
        city,
        street,
        house,
        flat,
        formattedAddress,
        isDefault,
      });

      return res.status(201).json({
        success: true,
        message: "Address destination vector added successfully",
        data: address,
      });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Address vector insertion sequence rejected",
        { userId, error: error.message },
      );
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик извлечения всех адресов пользователя
   */
  async getAddresses(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User context missing" });
    }

    try {
      const addresses = await usersService.getUserAddresses(userId);
      return res.status(200).json({
        success: true,
        data: addresses,
      });
    } catch (error: any) {
      logger.error("users-controller", "Address pool retrieval loop failed", {
        userId,
        error: error.message,
      });
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }

  /**
   * HTTP-обработчик удаления адреса по ID
   */
  async deleteAddress(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    const { id } = req.params;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User context missing" });
    }

    if (!id || typeof id !== "string") {
      return res
        .status(400)
        .json({
          error:
            "Bad Request: Address target identifier parameter missing or invalid",
        });
    }

    try {
      // ИСПРАВЛЕНИЕ: Передаем id строго как string, фиксируя тип для компилятора
      const addressId: string = id;
      await usersService.deleteAddress(userId, addressId);

      return res.status(200).json({
        success: true,
        message: "Address destination vector successfully terminated",
      });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Address purge invocation sequence rejected",
        { userId, addressId: id, error: error.message },
      );
      return res.status(400).json({ error: error.message });
    }
  }

  /**
   * HTTP-обработчик привязки push-токена устройства
   */
  async registerDeviceToken(req: Request, res: Response): Promise<any> {
    const userId = req.user?.id;
    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User context missing" });
    }

    try {
      const { token, os } = req.body;

      if (!token || !os) {
        return res
          .status(400)
          .json({
            error:
              "Bad Request: Missing notification channel properties (token, os)",
          });
      }

      if (!["ios", "android", "web"].includes(os)) {
        return res
          .status(400)
          .json({
            error: "Bad Request: Unsupported OS channel parameter target",
          });
      }

      const savedToken = await usersService.registerDeviceToken(
        userId,
        token,
        os,
      );

      return res.status(201).json({
        success: true,
        message: "Device notification registration leasing active",
        data: savedToken,
      });
    } catch (error: any) {
      logger.error(
        "users-controller",
        "Device destination token attachment context crashed",
        { userId, error: error.message },
      );
      return res.status(400).json({ error: error.message });
    }
  }
}

export const usersController = new UsersController();
