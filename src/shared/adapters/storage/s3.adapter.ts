import {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
} from "@aws-sdk/client-s3";
import { IStorageAdapter } from "./storage.interface";
import { logger } from "../../logger";

export class S3StorageAdapter implements IStorageAdapter {
  private readonly client: S3Client;
  private readonly defaultBucket: string;
  private readonly publicBaseUrl: string;

  constructor() {
    const endpoint = process.env.S3_ENDPOINT || "https://cloud.ru";
    const region = process.env.S3_REGION || "ru-central-1";
    const accessKeyId = process.env.S3_ACCESS_KEY_ID || "";
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY || "";

    this.defaultBucket = process.env.S3_BUCKET || "bucket-3316f8";
    // Формат публичного URL в Cloud.ru: https://cloud.ru
    this.publicBaseUrl = (
      process.env.S3_PUBLIC_URL || `https://${this.defaultBucket}.s3.cloud.ru`
    ).replace(/\/$/, "");

    if (!accessKeyId || !secretAccessKey) {
      logger.warn(
        "storage-adapter",
        "S3 credentials missing inside environment variables. Uploads may fail.",
      );
    }

    this.client = new S3Client({
      endpoint,
      region,
      credentials: {
        accessKeyId,
        secretAccessKey,
      },
      // Cloud.ru Object Storage корректно работает с path-style и virtual-hosted-style;
      // forcePathStyle: true гарантирует совместимость с любым именем бакета
      forcePathStyle: true,
    });
  }

  async uploadFile(
    bucketName: string,
    folder: string,
    fileBuffer: Buffer,
    fileName: string,
    mimeType: string,
  ): Promise<string> {
    const targetBucket = process.env.S3_BUCKET || bucketName;
    const cleanFolder = folder.replace(/^\/+|\/+$/g, "");
    const objectKey = cleanFolder ? `${cleanFolder}/${fileName}` : fileName;

    try {
      logger.info("storage-adapter", "Uploading object to Cloud.ru S3...", {
        bucket: targetBucket,
        objectKey,
      });

      await this.client.send(
        new PutObjectCommand({
          Bucket: targetBucket,
          Key: objectKey,
          Body: fileBuffer,
          ContentType: mimeType,
          ACL: "public-read",
        }),
      );

      const publicUrl = `${this.publicBaseUrl}/${objectKey}`;

      logger.info(
        "storage-adapter",
        "File uploaded successfully to Cloud.ru S3",
        { publicUrl },
      );

      return publicUrl;
    } catch (error: any) {
      logger.error("storage-adapter", "Cloud.ru S3 upload execution failed", {
        error: error.message,
        objectKey,
      });
      throw error;
    }
  }

  async deleteFile(bucketName: string, fileUrl: string): Promise<void> {
    const targetBucket = process.env.S3_BUCKET || bucketName;

    try {
      const prefix = `${this.publicBaseUrl}/`;
      if (!fileUrl.startsWith(prefix)) {
        logger.warn(
          "storage-adapter",
          "File deletion skipped: URL does not match configured S3_PUBLIC_URL",
          { fileUrl, expectedPrefix: prefix },
        );
        return;
      }

      const objectKey = decodeURIComponent(fileUrl.slice(prefix.length));

      await this.client.send(
        new DeleteObjectCommand({
          Bucket: targetBucket,
          Key: objectKey,
        }),
      );

      logger.info("storage-adapter", "Object deleted from Cloud.ru S3", {
        objectKey,
        bucket: targetBucket,
      });
    } catch (error: any) {
      logger.error("storage-adapter", "Cloud.ru S3 deletion failed", {
        error: error.message,
        fileUrl,
      });
      throw error;
    }
  }
}

export const storageAdapter: IStorageAdapter = new S3StorageAdapter();
