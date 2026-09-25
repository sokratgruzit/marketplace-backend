import { Router } from "express";
import { usersController } from "./users.controller";
import { authenticateJWT } from "../../shared/auth.middleware"; // ИМПОРТ МИДЛВАРИ АВТОРИЗАЦИИ

const router = Router();

// Стандартные роуты авторизации
router.post("/register", usersController.register);
router.post("/login", usersController.login);

// Публичные роуты восстановления доступа к аккаунту
router.post("/forgot-password", usersController.forgotPassword);
router.post("/reset-password", usersController.resetPassword);

// ЗАЩИЩЕННЫЕ РОУТЫ: Управление профилем пользователя (Аватар, Описание магазина)
router.patch("/profile", authenticateJWT, usersController.updateProfile);

// ЗАЩИЩЕННЫЕ РОУТЫ: Сохраненные адреса доставки (Синхронизировано под Сагу Почты России)
router.post("/addresses", authenticateJWT, usersController.addAddress);
router.get("/addresses", authenticateJWT, usersController.getAddresses);
router.delete("/addresses/:id", authenticateJWT, usersController.deleteAddress);

// ЗАЩИЩЕННЫЕ РОУТЫ: Привязка уникальных токенов устройств под push-уведомления
router.post(
  "/device-tokens",
  authenticateJWT,
  usersController.registerDeviceToken,
);

export const usersRouter = router;
