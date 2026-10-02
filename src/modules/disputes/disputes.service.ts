import { eq, and, desc } from "drizzle-orm";
import { db } from "../../config/database";
import { redisConnection } from "../../config/redis";
import { disputes, disputeMessages } from "./disputes.schema";
import { ordersService } from "../orders/orders.service";
import { eventBus } from "../../shared/event-bus";
import { logger } from "../../shared/logger";

export interface CreateDisputeInput {
  orderId: string;
  claimantId: string; // Покупатель, открывающий спор
  reason: "not_received" | "damaged_goods" | "wrong_item" | "wrong_quantity";
  description: string;
  attachments?: string[]; // Плоские URL картинок/видео из storage
}

export interface SendMessageInput {
  disputeId: string;
  senderId: string; // Покупатель, Вендор или Админ
  message: string;
  attachments?: string[];
}

export class DisputesService {
  /**
   * Открытие нового спора покупателем с жесткой валидацией тайм-лимитов 14/30 дней
   */
  async createDispute(input: CreateDisputeInput): Promise<any> {
    // 1. Извлекаем point-in-time контекст заказа из изолированного сервиса orders
    const orderContext = await ordersService.getOrderById(
      input.orderId,
      input.claimantId,
    );

    if (!orderContext) {
      logger.error(
        "disputes-service",
        "Order context validation failed: target order not found or access restricted",
        {
          orderId: input.orderId,
          claimantId: input.claimantId,
        },
      );
      throw new Error("Order not found or access restricted");
    }

    // Проверяем, не открыт ли уже спор по этому заказу, чтобы исключить дублирование
    const [existingDispute] = await db
      .select()
      .from(disputes)
      .where(eq(disputes.orderId, input.orderId))
      .limit(1);

    if (existingDispute) {
      throw new Error(
        `Dispute for order ${input.orderId} has already been initialized`,
      );
    }

    const now = new Date();
    const orderUpdatedAt = new Date(orderContext.updatedAt);
    const msDiff = now.getTime() - orderUpdatedAt.getTime();
    const daysDiff = msDiff / (1000 * 60 * 60 * 24);

    // 2. ЖЕСТКАЯ ПРОДАКШЕН-ВАЛИДАЦИЯ ВРЕМЕННЫХ ОКН
    if (orderContext.status === "delivered") {
      // Окно защиты на брак/несоответствие — строго 14 дней с момента вручения
      if (daysDiff > 14) {
        logger.warn(
          "disputes-service",
          "Dispute opening blocked: 14 days window expired after delivery",
          {
            orderId: input.orderId,
            daysPassed: daysDiff,
          },
        );
        throw new Error(
          "The 14-day protection window for this delivered order has expired",
        );
      }
    } else if (orderContext.status === "shipped") {
      // Окно защиты от утери посылки в пути — открывается только через 30 дней после отгрузки
      if (daysDiff < 30) {
        logger.warn(
          "disputes-service",
          "Dispute opening blocked: delivery protection TTL is still active",
          {
            orderId: input.orderId,
            daysPassed: daysDiff,
          },
        );
        throw new Error(
          `Order is still in transit. You can open a dispute if it does not arrive within 30 days (Days passed: ${Math.floor(daysDiff)})`,
        );
      }

      if (input.reason !== "not_received") {
        throw new Error(
          "Only 'not_received' claim reason is permitted while order is in transit",
        );
      }
    } else {
      // Запрещено открывать спор на этапах pending/paid, пока склад собирает посылку
      throw new Error(
        `Cannot open a dispute for an order with current status: '${orderContext.status}'`,
      );
    }

    // Извлекаем уникальный ID вендора из первой позиции состава заказа для плоской связи
    const firstItem = orderContext.items?.[0];
    if (!firstItem || !firstItem.vendorId) {
      throw new Error(
        "Malformed order context: missing internal vendor structure links",
      );
    }
    const vendorId = firstItem.vendorId as string;

    // 3. АТОМАРНАЯ ТРАНЗАКЦИЯ СОЗДАНИЯ СПОРА И СТАРТОВОГО ЧАТ-ЛОГА
    const disputeResult = await db.transaction(async (tx) => {
      const [insertedDispute] = await tx
        .insert(disputes)
        .values({
          orderId: input.orderId,
          claimantId: input.claimantId,
          vendorId,
          reason: input.reason,
          description: input.description,
          status: "opened",
        })
        .returning();

      // Автоматически пишем описание претензии как первое сообщение в чат спора
      await tx.insert(disputeMessages).values({
        disputeId: insertedDispute.id,
        senderId: input.claimantId,
        message: input.description,
        attachments: input.attachments || [],
      });

      return insertedDispute;
    });

    logger.info(
      "disputes-service",
      "Dispute case successfully opened and registered in ledger",
      {
        disputeId: disputeResult.id,
        orderId: input.orderId,
      },
    );

    // 4. ПУБЛИКАЦИЯ СОБЫТИЯ В REDIS EVENTBUS ДЛЯ БЛОКИРОВКИ КЛИРИНГА ШАГА 5
    await eventBus.publish("disputes", "dispute.opened", {
      disputeId: disputeResult.id,
      orderId: disputeResult.orderId,
      claimantId: disputeResult.claimantId,
      vendorId: disputeResult.vendorId,
    });

    return disputeResult;
  }
  /**
   * Отправка сообщения в чат диспута с мгновенной Pub/Sub трансляцией в SSE-каналы участников
   */
  async sendMessage(input: SendMessageInput): Promise<any> {
    const [disputeRecord] = await db
      .select()
      .from(disputes)
      .where(eq(disputes.id, input.disputeId))
      .limit(1);

    if (!disputeRecord) {
      throw new Error("Dispute case context not found");
    }

    const [newMessage] = await db
      .insert(disputeMessages)
      .values({
        disputeId: input.disputeId,
        senderId: input.senderId,
        message: input.message,
        attachments: input.attachments || [],
      })
      .returning();

    // Переводим спор в статус 'under_review' при первом ответе сторон или админа
    if (
      disputeRecord.status === "opened" &&
      input.senderId !== disputeRecord.claimantId
    ) {
      await db
        .update(disputes)
        .set({ status: "under_review", updatedAt: new Date() })
        .where(eq(disputes.id, input.disputeId));
    }

    logger.info(
      "disputes-service",
      "New chat message committed to dispute log",
      {
        messageId: newMessage.id,
        disputeId: input.disputeId,
      },
    );

    // 5. МГНОВЕННЫЙ PUB/SUB ТРАНСПОРТ ЖИВОГО ЧАТА МИНУЯ WEBSOCKETS
    const chatLivePayload = JSON.stringify({
      type: "dispute_chat_message",
      disputeId: input.disputeId,
      messageId: newMessage.id,
      senderId: newMessage.senderId,
      message: newMessage.message,
      attachments: newMessage.attachments,
      createdAt: newMessage.createdAt,
    });

    // Выстреливаем пуш во все стороны параллельно, чтобы обновить экраны у всех в сети
    await redisConnection.publish(
      `notifications:${disputeRecord.claimantId}`,
      chatLivePayload,
    );
    await redisConnection.publish(
      `notifications:${disputeRecord.vendorId}`,
      chatLivePayload,
    );

    if (disputeRecord.arbiterId) {
      await redisConnection.publish(
        `notifications:${disputeRecord.arbiterId}`,
        chatLivePayload,
      );
    }

    return newMessage;
  }

  /**
   * Вынесение вердикта арбитража (Доступно строго Admin маркетплейса)
   */
  async resolveDispute(
    disputeId: string,
    arbiterId: string,
    resolution: "refund" | "payout",
    summary: string,
  ): Promise<any> {
    const [disputeRecord] = await db
      .select()
      .from(disputes)
      .where(eq(disputes.id, disputeId))
      .limit(1);

    if (!disputeRecord) {
      throw new Error("Dispute case not found");
    }

    if (
      disputeRecord.status === "resolved_refund" ||
      disputeRecord.status === "resolved_payout"
    ) {
      throw new Error(
        "This dispute has already been finalized and settled by administration",
      );
    }

    const targetStatus =
      resolution === "refund" ? "resolved_refund" : "resolved_payout";

    // 1. Атомарно закрываем кейс в СУБД схемы disputes
    const [updatedDispute] = await db
      .update(disputes)
      .set({
        status: targetStatus,
        resolutionSummary: summary,
        arbiterId,
        updatedAt: new Date(),
      })
      .where(eq(disputes.id, disputeId))
      .returning();

    logger.info(
      "disputes-service",
      "Dispute case resolved and finalized by platform arbiter",
      {
        disputeId,
        resolution,
        arbiterId,
      },
    );

    // 2. РАСПРЕДЕЛЕННОЕ ВЕТВЛЕНИЕ КОМАНД КОМПЕНСАЦИЙ ИЛИ КЛИРИНГА В REDIS
    if (resolution === "refund") {
      // Сценарий А: Полный возврат покупателю. Биллинг спишет held_balance и вернет кэш на карту покупателя
      await eventBus.publish("disputes", "billing.refund_escrow_command", {
        orderId: disputeRecord.orderId,
        claimantId: disputeRecord.claimantId,
        vendorId: disputeRecord.vendorId,
      });

      await eventBus.publish("disputes", "orders.update_status_command", {
        orderId: disputeRecord.orderId,
        status: "cancelled", // Переводим заголовок заказа в финальный архив отмены
      });
    } else {
      // Сценарий Б: Выплата продавцу. Инициируем принудительный запуск Шага 5 разморозки денег и сплитов
      await eventBus.publish(
        "disputes",
        "billing.force_platform_settlement_command",
        {
          orderId: disputeRecord.orderId,
          vendorId: disputeRecord.vendorId,
        },
      );

      await eventBus.publish("disputes", "orders.update_status_command", {
        orderId: disputeRecord.orderId,
        status: "delivered", // Принудительно закрываем заказ в успешный статус
      });
    }

    // Извещаем участников через живой Pub/Sub пуш о вердикте
    const verdictPayload = JSON.stringify({
      type: "dispute_resolved",
      disputeId,
      resolution: targetStatus,
      summary,
    });

    await redisConnection.publish(
      `notifications:${disputeRecord.claimantId}`,
      verdictPayload,
    );
    await redisConnection.publish(
      `notifications:${disputeRecord.vendorId}`,
      verdictPayload,
    );

    return updatedDispute;
  }

  /**
   * Получение истории сообщений конкретного спора
   */
  async getDisputeMessages(disputeId: string): Promise<any[]> {
    return db
      .select()
      .from(disputeMessages)
      .where(eq(disputeMessages.disputeId, disputeId))
      .orderBy(disputeMessages.createdAt);
  }
}

export const disputesService = new DisputesService();
