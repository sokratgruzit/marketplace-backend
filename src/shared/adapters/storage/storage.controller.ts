import { Request, Response } from "express";
import { storageAdapter } from "./supabase.adapter";
import { logger } from "../../logger";
import crypto from "crypto";

export class StorageController {
  /**
   * HTTP-обработчик для универсальной загрузки файлов на маркетплейс
   */
  async upload(req: Request, res: Response): Promise<any> {
    try {
      // Файл автоматически парсится multer и попадает в req.file
      const file = req.file;

      // Динамически считываем папку назначения из query-параметра (по дефолту 'media')
      const folder = (req.query.folder as string) || "media";

      if (!file) {
        return res
          .status(400)
          .json({ error: "Bad Request: No file attached to the form payload" });
      }

      // Генерируем гарантированно уникальное имя файла на диске с сохранением его исходного расширения
      const fileExtension = file.originalname.split(".").pop() || "jpg";
      const uniqueFileName = `${crypto.randomUUID()}.${fileExtension}`;

      // Вызываем наш абстрактный адаптер для отправки бинарного буфера в бакет Supabase
      const publicUrl = await storageAdapter.uploadFile(
        "marketplace",
        folder,
        file.buffer,
        uniqueFileName,
        file.mimetype,
      );

      // Возвращаем фронтенду готовую чистую строчку URL для сохранения в профиле или каталоге
      return res.status(201).json({
        success: true,
        message: "File uploaded successfully to cloud object ledger",
        url: publicUrl,
      });
    } catch (error: any) {
      logger.error(
        "storage-controller",
        "Intercepted file upload sequence crashed",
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
   * HTTP-обработчик для удаления файлов из облачного хранилища по их URL
   */
  async delete(req: Request, res: Response): Promise<any> {
    try {
      const { url } = req.body;

      if (!url || typeof url !== "string") {
        return res.status(400).json({
          error:
            "Bad Request: Missing required field 'url' or parameter is not a valid string",
        });
      }

      logger.info(
        "storage-controller",
        "Initiating file deletion request sequence",
        { url },
      );

      // Вызываем метод очистки из нашего адаптера
      await storageAdapter.deleteFile("marketplace", url);

      return res.status(200).json({
        success: true,
        message: "Object successfully purged from cloud storage bucket",
      });
    } catch (error: any) {
      // ИСПРАВЛЕНИЕ: Читаем url напрямую из req.body.url, так как переменная url из блока try здесь недоступна
      logger.error(
        "storage-controller",
        "File deletion routing execution failed",
        {
          error: error.message,
          url: req.body?.url,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  }
}

export const storageController = new StorageController();
