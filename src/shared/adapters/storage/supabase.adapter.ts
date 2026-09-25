import { IStorageAdapter } from "./storage.interface";
import { logger } from "../../logger";

export class SupabaseStorageAdapter implements IStorageAdapter {
  private readonly supabaseUrl: string;
  private readonly supabaseServiceKey: string;

  constructor() {
    this.supabaseUrl = process.env.SUPABASE_URL || "";
    this.supabaseServiceKey =
      process.env.SUPABASE_SERVICE_ROLE_KEY ||
      process.env.SUPABASE_ANON_KEY ||
      "";

    if (!this.supabaseUrl || !this.supabaseServiceKey) {
      logger.warn(
        "storage-adapter",
        "Supabase credentials missing inside environment vectors. Uploads may crash.",
      );
    }
  }

  async uploadFile(
    bucketName: string,
    folder: string,
    fileBuffer: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const cleanFolder = folder.replace(/\/\$/, "");
    const objectPath = `${cleanFolder}/${fileName}`;
    const uploadUrl = `${this.supabaseUrl}/storage/v1/object/${bucketName}/${objectPath}`;

    try {
      logger.info(
        "storage-adapter",
        "Dispatching multi-part binary stream payload to Supabase...",
        { bucketName, objectPath },
      );

      const binaryBody = new Uint8Array(fileBuffer);

      // ИСПРАВЛЕНИЕ: Передаем заголовки строго по спецификации Supabase REST API (apikey в нижнем регистре без дефисов)
      const response = await fetch(uploadUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.supabaseServiceKey}`,
          apikey: this.supabaseServiceKey, // Изменено с API-KEY на apikey
          "Content-Type": mimeType,
          "x-upsert": "true",
        },
        body: binaryBody,
      });

      if (!response.ok) {
        const errorPayload = await response.text();
        throw new Error(
          `Supabase Storage REST engine responded with HTTP ${response.status}: ${errorPayload}`,
        );
      }

      const publicUrl = `${this.supabaseUrl}/storage/v1/object/public/${bucketName}/${objectPath}`;

      logger.info(
        "storage-adapter",
        "File uploaded successfully. Public context lease generated",
        { publicUrl },
      );
      return publicUrl;
    } catch (error: any) {
      logger.error("storage-adapter", "Cloud object upload execution crashed", {
        error: error.message,
        objectPath,
      });
      throw error;
    }
  }

  async deleteFile(bucketName: string, fileUrl: string): Promise<void> {
    try {
      // Извлекаем чистый относительный путь к объекту из полной строки URL
      const searchMarker = `/storage/v1/object/public/${bucketName}/`;
      const markerIndex = fileUrl.indexOf(searchMarker);

      if (markerIndex === -1) {
        logger.warn(
          "storage-adapter",
          "File deletion skipped: URL format does not match bucket criteria",
          { fileUrl },
        );
        return;
      }

      const objectPath = fileUrl.substring(markerIndex + searchMarker.length);
      const deleteUrl = `${this.supabaseUrl}/storage/v1/object/${bucketName}`;

      // ИСПРАВЛЕНИЕ: Привели заголовки авторизации к нижнему регистру 'apikey' по спецификации Supabase
      const response = await fetch(deleteUrl, {
        method: "DELETE",
        headers: {
          Authorization: `Bearer ${this.supabaseServiceKey}`,
          apikey: this.supabaseServiceKey, // Изменено с API-KEY на apikey
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ prefixes: [objectPath] }),
      });

      if (!response.ok) {
        const errorPayload = await response.text();
        throw new Error(`Supabase Storage deletion failed: ${errorPayload}`);
      }

      logger.info(
        "storage-adapter",
        "Object purged from cloud storage bucket",
        { objectPath, bucketName },
      );
    } catch (error: any) {
      logger.error(
        "storage-adapter",
        "Failed to execute cloud object deletion route",
        { error: error.message, fileUrl },
      );
      throw error;
    }
  }
}

export const storageAdapter: IStorageAdapter = new SupabaseStorageAdapter();
