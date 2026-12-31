import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnApplicationShutdown,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  AccountStatus,
  AuthTokenType,
  Prisma,
  UserRole,
} from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { readNotificationSettings } from '@modules/notifications/notifications.config';

/** A self-registration that is still unverified after this long is removed. */
export const PENDING_REGISTRATION_TTL_MS = 24 * 60 * 60 * 1000;
/** How often the background job looks for expired registrations. */
const CLEANUP_INTERVAL_MS = 60 * 60 * 1000;

/**
 * An incomplete registration that may be removed: still PENDING_VERIFICATION, created more
 * than 24 hours ago with no verification code sent in the last 24 hours, self-registered (an administrator-created supervisor waiting for the
 * 7-day activation link is never touched), never deleted by its owner, and not part of any
 * team or project. Verified accounts are ACTIVE and never match.
 */
export function expiredPendingRegistrationWhere(
  now: Date,
): Prisma.UserWhereInput {
  const cutoff = new Date(now.getTime() - PENDING_REGISTRATION_TTL_MS);
  return {
    status: AccountStatus.PENDING_VERIFICATION,
    emailVerifiedAt: null,
    deletedAt: null,
    role: { in: [UserRole.STUDENT, UserRole.SUPERVISOR] },
    createdAt: { lt: cutoff },
    AND: [
      // administrator-created supervisor waiting for the activation link: never removed
      { authTokens: { none: { type: AuthTokenType.ACCOUNT_ACTIVATION } } },
      // no verification code in the last 24 hours (a corrected e-mail restarts the clock)
      {
        authTokens: {
          none: {
            type: AuthTokenType.EMAIL_VERIFICATION,
            createdAt: { gte: cutoff },
          },
        },
      },
    ],
    teams: { none: {} },
    projects: { none: {} },
  };
}

/**
 * Removes incomplete, unverified self-registrations after 24 hours (hourly background job,
 * and on demand when someone registers again with the same e-mail). Each account is
 * deleted on its own: one that cannot be removed is logged and left for the next run.
 */
@Injectable()
export class PendingRegistrationsService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private readonly logger = new Logger('PendingRegistrations');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap() {
    // tests and read-only runs have no background jobs (same switch as storage cleanup)
    const { settings } = readNotificationSettings({
      REMINDERS_ENABLED: this.config.get<string>('REMINDERS_ENABLED'),
    });
    if (!settings.remindersEnabled) return;
    this.timer = setInterval(() => void this.runOnce(), CLEANUP_INTERVAL_MS);
    this.timer.unref?.();
    void this.runOnce();
  }

  onApplicationShutdown() {
    if (this.timer) clearInterval(this.timer);
  }

  /** One background run; skipped while the previous one is still going. */
  async runOnce(now = new Date()) {
    if (this.running) return 0;
    this.running = true;
    try {
      return await this.removeExpired(now);
    } catch (error) {
      this.logger.warn(
        `pending registrations cleanup failed: ${(error as Error)?.name ?? 'error'}`,
      );
      return 0;
    } finally {
      this.running = false;
    }
  }

  /** Deletes every expired pending registration; returns how many were removed. */
  async removeExpired(now = new Date()): Promise<number> {
    const rows = await this.prisma.user.findMany({
      where: expiredPendingRegistrationWhere(now),
      select: { id: true },
      take: 500,
    });
    let removed = 0;
    for (const { id } of rows) {
      if (await this.removeOne(id, now)) removed++;
    }
    if (removed) {
      this.logger.log(`${removed} unverified registration(s) older than 24 h removed`);
    }
    return removed;
  }

  /**
   * Removes one account if it is (still) an expired pending registration. Used before a
   * new registration with the same e-mail or student number.
   */
  async removeIfExpired(userId: string, now = new Date()): Promise<boolean> {
    const row = await this.prisma.user.findFirst({
      where: { id: userId, ...expiredPendingRegistrationWhere(now) },
      select: { id: true },
    });
    return row ? this.removeOne(row.id, now) : false;
  }

  private async removeOne(id: string, now: Date): Promise<boolean> {
    try {
      // re-checked inside the transaction: never removes an account verified meanwhile
      return await this.prisma.$transaction(async (tx) => {
        const still = await tx.user.findFirst({
          where: { id, ...expiredPendingRegistrationWhere(now) },
          select: { id: true },
        });
        if (!still) return false;
        await tx.user.delete({ where: { id } });
        return true;
      });
    } catch (error) {
      this.logger.warn(
        `unverified registration ${id} not removed: ${(error as { code?: string })?.code ?? (error as Error)?.name}`,
      );
      return false;
    }
  }
}
