/**
 * Универсальный контракт для работы с объектными хранилищами (S3, Supabase, Cloud.ru)
 */
export interface IStorageAdapter {
  /**
   * Загрузка бинарного буфера файла в облачное хранилище
   * @param bucketName Имя целевого бакета (в нашем случае 'marketplace')
   * @param folder Внутренняя папка для группировки (например, 'users' или 'products')
   * @param fileBuffer Бинарный буфер файла из оперативной памяти (multer memoryStorage)
   * @param fileName Уникальное имя файла на диске
   * @param mimeType MIME-тип файла (image/jpeg, image/png, image/webp)
   * @returns Полная публичная URL ссылка на загруженный объект
   */
  uploadFile(
    bucketName: string,
    folder: string,
    fileBuffer: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<string>;

  /**
   * Удаление файла из облачного хранилища по его публичной ссылке
   */
  deleteFile(bucketName: string, fileUrl: string): Promise<void>;
}
