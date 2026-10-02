import { Request, Response } from "express";
import { disputesService } from "./disputes.service";
import { logger } from "../../shared/logger"; // Твой AppLogger

export class DisputesController {
  /**
   * [ROUTE 34 - NEW] POST /api/disputes | Открытие нового спора покупателем
   */
  public create = async (req: Request, res: Response): Promise<any> => {
    const claimantId = req.user?.id;
    const { orderId, reason, description, attachments } = req.body;

    if (!claimantId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    if (!orderId || !reason || !description) {
      return res
        .status(400)
        .json({
          error:
            "Bad Request: 'orderId', 'reason', and 'description' fields are required",
        });
    }

    try {
      logger.info(
        "disputes-controller",
        "Processing request to open a new dispute case",
        { orderId, claimantId },
      );

      const newDispute = await disputesService.createDispute({
        orderId,
        claimantId,
        reason,
        description,
        attachments: attachments || [],
      });

      return res.status(201).json({
        success: true,
        data: newDispute,
      });
    } catch (error: any) {
      logger.error(
        "disputes-controller",
        "Failed to initialize dispute case ledger",
        {
          orderId,
          claimantId,
          error: error.message,
        },
      );
      return res.status(400).json({ error: error.message });
    }
  };

  /**
   * [ROUTE 35 - NEW] POST /api/disputes/:id/messages | Отправка сообщения в чат диспута
   */
  public sendMessage = async (req: Request, res: Response): Promise<any> => {
    const senderId = req.user?.id;
    const disputeId = req.params.id;
    const { message, attachments } = req.body;

    if (!senderId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    // Жесткая проверка типа параметра, исключающая string[]
    if (!disputeId || typeof disputeId !== "string") {
      return res
        .status(400)
        .json({
          error: "Bad Request: 'id' parameter must be a single string UUID",
        });
    }

    if (!message || typeof message !== "string" || message.trim() === "") {
      return res
        .status(400)
        .json({ error: "Bad Request: 'message' content cannot be empty" });
    }

    try {
      const newMessage = await disputesService.sendMessage({
        disputeId, // Теперь это гарантированно string
        senderId,
        message,
        attachments: attachments || [],
      });

      return res.status(201).json({
        success: true,
        data: newMessage,
      });
    } catch (error: any) {
      logger.error(
        "disputes-controller",
        "Failed to commit message execution flow into dispute log",
        {
          disputeId,
          senderId,
          error: error.message,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  };

  /**
   * [ROUTE 36 - NEW] GET /api/disputes/:id/messages | Получение истории чата спора
   */
  public getMessages = async (req: Request, res: Response): Promise<any> => {
    const disputeId = req.params.id;
    const userId = req.user?.id;

    if (!userId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    // Жесткая проверка типа параметра, исключающая string[]
    if (!disputeId || typeof disputeId !== "string") {
      return res
        .status(400)
        .json({
          error: "Bad Request: 'id' parameter must be a single string UUID",
        });
    }

    try {
      const history = await disputesService.getDisputeMessages(disputeId);

      return res.status(200).json({
        success: true,
        data: history,
      });
    } catch (error: any) {
      logger.error(
        "disputes-controller",
        "Failed to extract active dispute chat thread logs",
        {
          disputeId,
          userId,
          error: error.message,
        },
      );
      return res
        .status(500)
        .json({ error: "Internal Server Error", details: error.message });
    }
  };

  /**
   * [ROUTE 37 - NEW] POST /api/disputes/:id/resolve | Вынесение вердикта арбитража (Strict Admin Only)
   */
  public resolve = async (req: Request, res: Response): Promise<any> => {
    const arbiterId = req.user?.id;
    const disputeId = req.params.id;
    const { resolution, summary } = req.body;

    if (!arbiterId) {
      return res
        .status(401)
        .json({ error: "Unauthorized: User contextual data missing" });
    }

    // Жесткая проверка типа параметра, исключающая string[]
    if (!disputeId || typeof disputeId !== "string") {
      return res
        .status(400)
        .json({
          error: "Bad Request: 'id' parameter must be a single string UUID",
        });
    }

    if (!resolution || !summary) {
      return res
        .status(400)
        .json({
          error:
            "Bad Request: 'resolution' ('refund' | 'payout') and 'summary' are required",
        });
    }

    if (resolution !== "refund" && resolution !== "payout") {
      return res
        .status(400)
        .json({
          error:
            "Bad Request: 'resolution' target must be either 'refund' or 'payout'",
        });
    }

    try {
      logger.info(
        "disputes-controller",
        "Admin processing final resolution verdict for dispute case",
        { disputeId, arbiterId, resolution },
      );

      const resolvedDispute = await disputesService.resolveDispute(
        disputeId,
        arbiterId,
        resolution,
        summary,
      );

      return res.status(200).json({
        success: true,
        data: resolvedDispute,
      });
    } catch (error: any) {
      logger.error(
        "disputes-controller",
        "Admin resolution verdict transmission collapsed",
        {
          disputeId,
          arbiterId,
          error: error.message,
        },
      );
      return res.status(400).json({ error: error.message });
    }
  };
}

export const disputesController = new DisputesController();
