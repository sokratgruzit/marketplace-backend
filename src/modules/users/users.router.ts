import { Router } from "express";
import { usersController } from "./users.controller";

const router = Router();

// Стандартные роуты авторизации
router.post("/register", usersController.register);
router.post("/login", usersController.login);

// Публичные роуты восстановления доступа к аккаунту
router.post("/forgot-password", usersController.forgotPassword);
router.post("/reset-password", usersController.resetPassword);

export const usersRouter = router;
