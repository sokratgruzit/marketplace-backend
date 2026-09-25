import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { eq, and, gte, ne } from "drizzle-orm"; // ДОБАВЛЕН ИМПОРТ ne ОПЕРАТОРА
import { db } from "../../config/database";
import { users, userAddresses, deviceTokens } from "./users.schema"; // ДОБАВЛЕНЫ ИМПОРТЫ ТАБЛИЦ АДРЕСОВ И ТОКЕНОВ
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
      const [existingUserWithSlug] = await db
        .select()
        .from(users)
        .where(eq(users.slug, finalSlug))
        .limit(1);

      if (!existingUserWithSlug) {
        isSlugUnique = true;
      } else {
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
        slug: finalSlug,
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
      return;
    }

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

    const saltRounds = 10;
    const newPasswordHash = await bcrypt.hash(passwordPlain, saltRounds);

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

  /**
   * Обновление базовых полей профиля (Имя, Аватарка, Описание магазина)
   */
  async updateProfile(
    userId: string,
    data: {
      name?: string;
      avatarUrl?: string | null;
      description?: string | null;
    },
  ) {
    try {
      const updatePayload: any = { updatedAt: new Date() };

      if (data.name !== undefined) updatePayload.name = data.name;
      if (data.avatarUrl !== undefined)
        updatePayload.avatarUrl = data.avatarUrl;
      if (data.description !== undefined)
        updatePayload.description = data.description;

      const [updatedUser] = await db
        .update(users)
        .set(updatePayload)
        .where(eq(users.id, userId))
        .returning();

      if (!updatedUser) {
        throw new Error("User record not found");
      }

      logger.info(
        "users-service",
        `User profile attributes updated successfully`,
        { userId },
      );
      return updatedUser;
    } catch (error: any) {
      logger.error("users-service", `Failed to modify user profile metadata`, {
        userId,
        error: error.message,
      });
      throw error;
    }
  }

  /**
   * Добавление нового адреса с атомарной транзакционной гарантией уникальности флага 'isDefault'
   */
  async addAddress(
    userId: string,
    data: {
      title?: string;
      postalCode: string;
      country?: string;
      region: string;
      city: string;
      street: string;
      house: string;
      flat?: string | null;
      formattedAddress?: string | null;
      isDefault?: boolean;
    },
  ) {
    try {
      const isDefault = data.isDefault ?? false;

      const newAddress = await db.transaction(async (tx) => {
        // Если новый адрес устанавливается по умолчанию — сбрасываем флаг у всех старых адресов пользователя
        if (isDefault) {
          await tx
            .update(userAddresses)
            .set({ isDefault: false, updatedAt: new Date() })
            .where(
              and(
                eq(userAddresses.userId, userId),
                eq(userAddresses.isDefault, true),
              ),
            );
        }

        const [insertedAddress] = await tx
          .insert(userAddresses)
          .values({
            userId,
            title: data.title || "Мой адрес",
            postalCode: data.postalCode,
            country: data.country || "Россия",
            region: data.region,
            city: data.city,
            street: data.street,
            house: data.house,
            flat: data.flat || null,
            formattedAddress: data.formattedAddress || null,
            isDefault,
          })
          .returning();

        return insertedAddress;
      });

      logger.info(
        "users-service",
        `User structured shipping destination address registered`,
        {
          userId,
          addressId: newAddress.id,
        },
      );
      return newAddress;
    } catch (error: any) {
      logger.error(
        "users-service",
        `Failed to append structured destination vector`,
        { userId, error: error.message },
      );
      throw error;
    }
  }

  /**
   * Получение списка всех сохраненных адресов текущего пользователя
   */
  async getUserAddresses(userId: string) {
    try {
      return await db
        .select()
        .from(userAddresses)
        .where(eq(userAddresses.userId, userId))
        .orderBy(userAddresses.createdAt);
    } catch (error: any) {
      logger.error(
        "users-service",
        `Failed to extract user address pool vectors`,
        { userId, error: error.message },
      );
      throw error;
    }
  }

  /**
   * Удаление адреса по ID с проверкой прав владения
   */
  async deleteAddress(userId: string, addressId: string): Promise<void> {
    try {
      const [deletedRecord] = await db
        .delete(userAddresses)
        .where(
          and(
            eq(userAddresses.id, addressId),
            eq(userAddresses.userId, userId),
          ),
        )
        .returning();

      if (!deletedRecord) {
        throw new Error("Address record not found or access restricted");
      }

      logger.info("users-service", `Address vector terminated smoothly`, {
        userId,
        addressId,
      });
    } catch (error: any) {
      logger.error(
        "users-service",
        `Failed to purge destination vector from active ledger`,
        { userId, addressId, error: error.message },
      );
      throw error;
    }
  }

  /**
   * Регистрация push-токена устройства с превентивной защитой от дублирования
   */
  async registerDeviceToken(userId: string, token: string, os: string) {
    try {
      // Ищем, не привязан ли уже точно такой же токен к этому пользователю
      const [existingToken] = await db
        .select()
        .from(deviceTokens)
        .where(
          and(eq(deviceTokens.userId, userId), eq(deviceTokens.token, token)),
        )
        .limit(1);

      if (existingToken) {
        logger.info(
          "users-service",
          `Device push token link leasing valid. Registration skipped`,
          { userId },
        );
        return existingToken;
      }

      const [insertedToken] = await db
        .insert(deviceTokens)
        .values({
          userId,
          token,
          os,
        })
        .returning();

      logger.info(
        "users-service",
        `New device destination push token wired to user session`,
        { userId, tokenId: insertedToken.id },
      );
      return insertedToken;
    } catch (error: any) {
      logger.error(
        "users-service",
        `Failed to intercept and write device notification channel registry`,
        { userId, error: error.message },
      );
      throw error;
    }
  }
}

export const usersService = new UsersService();
