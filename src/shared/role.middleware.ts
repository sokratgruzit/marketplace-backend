import { Request, Response, NextFunction } from "express";
import { logger } from "./logger";

/**
 * Role-Based Access Control (RBAC) middleware
 */
export const authorizeRoles = (allowedRoles: string[]) => {
  return (req: Request, res: Response, next: NextFunction): any => {
    const userRole = req.user?.role;

    if (!userRole || !allowedRoles.includes(userRole)) {
      logger.warn(
        "role-middleware",
        "Access blocked: Insufficient permissions",
        {
          userId: req.user?.id,
          userRole,
          requiredRoles: allowedRoles,
        },
      );
      return res
        .status(403)
        .json({
          error: "Forbidden: You do not have permission to perform this action",
        });
    }

    return next();
  };
};
