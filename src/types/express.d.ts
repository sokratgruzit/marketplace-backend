import { Request } from "express";

export interface UserPayload {
  id: string;
  email: string;
  role: "customer" | "vendor" | "admin";
}

declare global {
  namespace Express {
    interface Request {
      // Расширяем стандартный запрос данными из нашего JWT-токена
      user?: UserPayload;
    }
  }
}
