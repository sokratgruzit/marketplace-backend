import { eq } from "drizzle-orm"; // Исправлено: Импорт перенесен на самый верх
import { db } from "../../config/database";
import { redisConnection } from "../../config/redis"; // Исправлено: Импортируем строго из конфига редиса
import { notificationLogs } from "./notifications.schema";
import { logger } from "../../shared/logger"; // Твой AppLogger
import nodemailer from "nodemailer";

export interface SendNotificationInput {
  userId: string;
  channel: "email" | "push" | "sms" | "browser"; // Расширено каналом browser под MVP
  recipient: string; // email, номер телефона, девайс-токен или 'online_session'
  title: string;
  body: string;
  referenceId?: string | null; // Разрешаем null для консистентности со схемой СУБД
}

export class NotificationsService {
  /**
   * Внутренний низкоуровневый движок для логирования и маршрутизации уведомлений
   */
  private async send(input: SendNotificationInput): Promise<any> {
    // 1. Создаем запись лога аудита в БД со статусом pending (Страховка доставки)
    const [logRecord] = await db
      .insert(notificationLogs)
      .values({
        userId: input.userId,
        channel: input.channel,
        recipient: input.recipient,
        title: input.title,
        body: input.body,
        referenceId: input.referenceId || null,
        status: "pending",
      })
      .returning();

    try {
      // 2. Маршрутизация по целевым транспортным шлюзам внешних провайдеров или в Pub/Sub
      switch (input.channel) {
        case "browser":
          // ПРОДАКШЕН-СТАНДАРТ: Публикуем событие в Redis Pub/Sub канал конкретного пользователя
          const pubSubMessage = JSON.stringify({
            id: logRecord.id,
            title: input.title,
            body: input.body,
            referenceId: input.referenceId || null,
          });

          await redisConnection.publish(
            `notifications:${input.userId}`,
            pubSubMessage,
          );
          break;

        case "email":
          await this.simulateEmailProvider(
            input.recipient,
            input.title,
            input.body,
          );
          break;

        case "push":
          await this.simulatePushProvider(
            input.recipient,
            input.title,
            input.body,
          );
          break;

        case "sms":
          await this.simulateSmsProvider(input.recipient, input.body);
          break;

        default:
          throw new Error(
            `Unsupported notification channel provider: '${input.channel}'`,
          );
      }

      // 3. Обновляем статус лога в СУБД на 'sent' после успешного прохождения шлюза
      const [successLog] = await db
        .update(notificationLogs)
        .set({
          status: "sent",
          sentAt: new Date(),
        })
        .where(eq(notificationLogs.id, logRecord.id))
        .returning();

      logger.info(
        "notifications-service",
        "Notification successfully processed through channel pipeline",
        {
          logId: successLog.id,
          channel: input.channel,
          userId: input.userId,
        },
      );

      return successLog;
    } catch (error: any) {
      logger.error(
        "notifications-service",
        "External gateway carrier dropped notification dispatch",
        {
          logId: logRecord.id,
          channel: input.channel,
          error: error.message,
        },
      );

      // 4. Фиксируем диагностику сбоя в базу для видимости в Outbox-Retry
      await db
        .update(notificationLogs)
        .set({
          status: "failed",
          errorMessage: error.message,
        })
        .where(eq(notificationLogs.id, logRecord.id));

      throw error;
    }
  }

  /**
   * Публичный высокоуровневый метод отправки Живых браузерных пушей (SSE канал)
   */
  async sendBrowserPush(
    userId: string,
    title: string,
    body: string,
    referenceId?: string | null,
  ): Promise<void> {
    await this.send({
      userId,
      channel: "browser",
      recipient: "online_session",
      title,
      body,
      referenceId,
    });
  }

  /**
   * Public high-level method to send transactional Emails
   */
  async sendEmail(
    userId: string,
    email: string,
    title: string,
    body: string,
    referenceId?: string | null,
  ): Promise<void> {
    await this.send({
      userId,
      channel: "email",
      recipient: email,
      title,
      body,
      referenceId,
    });
  }

  /**
   * Public high-level method to send Mobile Push Notifications
   */
  async sendPush(
    userId: string,
    deviceToken: string,
    title: string,
    body: string,
    referenceId?: string | null,
  ): Promise<void> {
    await this.send({
      userId,
      channel: "push",
      recipient: deviceToken,
      title,
      body,
      referenceId,
    });
  }

  /**
   * Public high-level method to send transactional SMS
   */
  async sendSms(
    userId: string,
    phoneNumber: string,
    body: string,
    referenceId?: string | null,
  ): Promise<void> {
    await this.send({
      userId,
      channel: "sms",
      recipient: phoneNumber,
      title: "SMS Notice",
      body,
      referenceId,
    });
  }

  // --- External Hardware Gateway Simulators ---

  /**
   * Настоящая физическая отправка через ваш Gmail SMTP-транспорт
   */
  private async simulateEmailProvider(
    to: string,
    subject: string,
    content: string,
  ): Promise<void> {
    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: parseInt(process.env.SMTP_PORT || "587", 10),
      secure: process.env.SMTP_SECURE === "true",
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
      tls: {
        rejectUnauthorized: false,
        minVersion: "TLSv1.2",
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 10000,
    });

    const fromEmail = process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER;
    const fromName = process.env.SMTP_FROM_NAME || "Marketplace Support";

    await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to,
      subject,
      text: content,
    });
  }

  private async simulatePushProvider(
    token: string,
    title: string,
    content: string,
  ): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 100)); // Simulated Firebase FCM API roundtrip latency
  }

  private async simulateSmsProvider(
    to: string,
    content: string,
  ): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, 200)); // Simulated Telecom SMS-Gateway roundtrip latency
  }
}

export const notificationsService = new NotificationsService();
