import { Router } from "express";
import multer from "multer";
import { storageController } from "./storage.controller";
import { authenticateJWT } from "../../auth.middleware"; // Используем вашу готовую мидлварь авторизации

const router = Router();

// Инициализируем multer строго в режиме буферизации памяти (без сохранения локально на диск сервера)
const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 5 * 1024 * 1024, // Жесткий лимит 5 МБ дублирует правила безопасности бакета Supabase
  },
});

// Защищенный роут загрузки медиафайлов. Поле в form-data должно называться strictly 'file'
router.post(
  "/upload",
  authenticateJWT, // Загружать файлы могут только авторизованные пользователи маркетплейса
  uploadMiddleware.single("file"), // Перехватываем одиночный файл по ключу 'file'
  storageController.upload,
);

// Защищенный роут удаления медиафайлов по их URL из бакета
router.delete(
  "/delete",
  authenticateJWT, // Удалять файлы из хранилища маркетплейса могут только авторизованные сессии
  storageController.delete,
);

export const storageRouter = router;
