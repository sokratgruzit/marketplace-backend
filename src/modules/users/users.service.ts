import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { eq, and, gte } from "drizzle-orm";
import { db } from "../../config/database";
import { users } from "./users.schema";
import { logger } from "../../shared/logger";
import { eventBus } from "../../shared/event-bus";
import { slugify } from "../../shared/utils/slugify";
import crypto from "crypto";

export class UsersService {
  private readonly jwtSecret = process.env.JWT_SECRET || "fallback_secret";

  /**
   * Регистрация нового пользователя с гарантированной генерацией уникального слага
   */
  async register(
    email: string,
    passwordPlain: string,
    name: string,
    role: "customer" | "vendor" = "customer",
  ) {
    // 1. Проверяем, занят ли email
    const [existingUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (existingUser) {
      logger.warn(
        "users-service",
        `Registration failed: email ${email} already exists`,
      );
      throw new Error("Email is already registered");
    }

    // 2. Хэшируем пароль (соль = 10 раундов)
    const saltRounds = 10;
    const passwordHash = await bcrypt.hash(passwordPlain, saltRounds);

    // 3. ЦИКЛ ПРОВЕРКИ УНИКАЛЬНОСТИ СЛАГА НА ДИСКЕ
    const baseSlug = slugify(name);
    let finalSlug = baseSlug;
    let counter = 1;
    let isSlugUnique = false;

    while (!isSlugUnique) {
      // ИСПРАВЛЕНИЕ: Проверяем уникальность строго по колонке users.slug, а не по токену сброса!
      const [existingUserWithSlug] = await db
        .select()
        .from(users)
        .where(eq(users.slug, finalSlug))
        .limit(1);

      if (!existingUserWithSlug) {
        // Если никого не нашли — слаг свободен! Выходим из цикла
        isSlugUnique = true;
      } else {
        // Если слаг занят, прибавляем дефис и счетчик (например: master-lohundra-1)
        finalSlug = `${baseSlug}-${counter}`;
        counter++;
      }
    }

    // 4. Сохраняем пользователя в PostgreSQL Supabase
    const [newUser] = await db
      .insert(users)
      .values({
        email,
        passwordHash,
        name,
        role,
        slug: finalSlug, // Передаем гарантированно уникальный слаг
      })
      .returning();

    logger.info(
      "users-service",
      `User successfully registered with unique slug [${newUser.slug}] and ID: ${newUser.id}`,
    );

    // 5. Публикуем интеграционное событие в асинхронную шину Redis
    await eventBus.publish("users", "user.registered", {
      userId: newUser.id,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      slug: newUser.slug,
    });

    return {
      id: newUser.id,
      email: newUser.email,
      name: newUser.name,
      role: newUser.role,
      slug: newUser.slug,
    };
  }

  /**
   * Аутентификация (Вход) пользователя и генерация JWT
   */
  async login(email: string, passwordPlain: string) {
    // 1. Ищем пользователя в базе
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);
    if (!user) {
      logger.warn(
        "users-service",
        `Login failed: user with email ${email} not found`,
      );
      throw new Error("Invalid email or password");
    }

    // 2. Проверяем пароль
    const isPasswordValid = await bcrypt.compare(
      passwordPlain,
      user.passwordHash,
    );
    if (!isPasswordValid) {
      logger.warn(
        "users-service",
        `Login failed: wrong password for email ${email}`,
      );
      throw new Error("Invalid email or password");
    }

    // 3. Генерируем JWT (токен живет 1 день)
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role },
      this.jwtSecret,
      { expiresIn: "1d" },
    );

    logger.info("users-service", `User ${user.id} logged in successfully`);

    return {
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
      },
    };
  }

  /**
   * Инициация сброса пароля: генерация токена и публикация события
   */
  async requestPasswordReset(email: string): Promise<void> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.email, email))
      .limit(1);

    if (!user) {
      logger.warn(
        "users-service",
        `Password reset requested for non-existent email: ${email}`,
      );
      // Возвращаем резолв ради безопасности, чтобы злоумышленники не перебирали базу email-адресов
      return;
    }

    // Генерируем токен и время жизни (текущее время + 1 час)
    const resetToken = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + 1);

    await db
      .update(users)
      .set({
        passwordResetToken: resetToken,
        passwordResetExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    logger.info(
      "users-service",
      `Password reset token successfully generated for user`,
      { userId: user.id },
    );

    // Публикуем асинхронное событие в рамках жесткой изоляции доменов
    await eventBus.publish("users", "user.password_reset_requested", {
      userId: user.id,
      email: user.email,
      name: user.name,
      token: resetToken,
    });
  }

  /**
   * Завершение сброса пароля: проверка токена и обновление хэша
   */
  async resetPassword(token: string, passwordPlain: string): Promise<void> {
    const now = new Date();

    // Ищем пользователя с подходящим токеном, у которого время жизни еще не истекло
    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          eq(users.passwordResetToken, token),
          gte(users.passwordResetExpiresAt, now),
        ),
      )
      .limit(1);

    if (!user) {
      logger.warn(
        "users-service",
        `Password reset failed: invalid or expired token used`,
      );
      throw new Error("Invalid or expired password reset token");
    }

    // Хэшируем новый пароль
    const saltRounds = 10;
    const newPasswordHash = await bcrypt.hash(passwordPlain, saltRounds);

    // Обновляем данные пользователя и очищаем временные поля сброса
    await db
      .update(users)
      .set({
        passwordHash: newPasswordHash,
        passwordResetToken: null,
        passwordResetExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, user.id));

    logger.info(
      "users-service",
      `Password successfully reset for user ID: ${user.id}`,
    );
  }
}

export const usersService = new UsersService();
