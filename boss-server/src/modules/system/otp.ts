import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "#database";
import { settings, twoFactor, user } from "#database/schema";

const OTP_SETTING_KEY = "otp_enabled";

/**
 * OTP（两步验证）全局开关与 twoFactorEnabled 同步。
 *
 * 约定：`user.twoFactorEnabled` 表示「已绑定 TOTP 且全局开关开启」，
 * 由 Better Auth twoFactor 插件在登录时据此强制二次验证。
 * 全局开关关闭时，所有用户的 twoFactorEnabled 都会被回写为 false，
 * 从而跳过登录二次验证，但绑定记录（two_factor 表）保持不变。
 */
export const otpService = {
  async isEnabled(): Promise<boolean> {
    const [row] = await db
      .select({ value: settings.value })
      .from(settings)
      .where(
        and(
          eq(settings.key, OTP_SETTING_KEY),
          eq(settings.enabled, true),
          isNull(settings.deleted_at),
        ),
      )
      .limit(1);
    return (row?.value ?? "false") === "true";
  },

  /** 绑定/解绑后，按当前全局开关回写单个用户的 twoFactorEnabled */
  async syncUser(userId: string): Promise<void> {
    const enabled = await this.isEnabled();
    const [record] = await db
      .select({ verified: twoFactor.verified })
      .from(twoFactor)
      .where(eq(twoFactor.userId, userId))
      .limit(1);
    const bound = !!record && record.verified !== false;
    await db
      .update(user)
      .set({ twoFactorEnabled: enabled && bound })
      .where(eq(user.id, userId));
  },

  /** 全局开关变更后，同步所有用户的 twoFactorEnabled */
  async syncAll(enabled: boolean): Promise<void> {
    if (enabled) {
      const bound = await db
        .select({ userId: twoFactor.userId })
        .from(twoFactor)
        .where(eq(twoFactor.verified, true));
      const ids = bound.map((row) => row.userId);
      if (ids.length > 0) {
        await db
          .update(user)
          .set({ twoFactorEnabled: true })
          .where(inArray(user.id, ids));
      }
      return;
    }
    await db.update(user).set({ twoFactorEnabled: false });
  },
};
