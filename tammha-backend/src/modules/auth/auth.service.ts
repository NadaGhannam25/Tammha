import {
  ForbiddenException,
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import { AccountStatus, AuthTokenType, User, UserRole } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { createHash, randomBytes } from 'crypto';
import { PrismaService } from '@/prisma/prisma.service';
import { isUniqueConstraintError } from '@common/utils/prisma-errors.util';
import { UsersService } from '@modules/users/users.service';
import { toSafeUser } from '@modules/users/user.mapper';
import { RegisterDto } from './dto/register.dto';
import { LoginDto } from './dto/login.dto';
import { AuthTokensDto } from './dto/auth-response.dto';
import { JwtPayload } from './interfaces/jwt-payload.interface';
import { AuthTokensService } from './auth-tokens.service';
import { AccountEmailService } from './account-email.service';
import { UniversityIdentityService } from './university-identity.service';
import { readEmailVerificationRequired } from './email-verification.config';
import {
  checkUniversityEmail,
  effectiveEmailDomains,
  normalizeEmailAddress,
} from '@common/identity/university-email-domains';
import { universityEmailRejected } from '@common/identity/university-email-errors';
import {
  findCatalogUniversity,
  normalizeUniversityName,
} from '@modules/universities/saudi-universities';
import { PendingRegistrationsService } from './pending-registrations.service';

/** Minimum time between two verification e-mails for one user. */
const RESEND_COOLDOWN_MS = 60 * 1000;
/** P17: a verification code is valid for 10 minutes. */
export const VERIFICATION_CODE_TTL_MS = 10 * 60 * 1000;
/** P17: at most this many verification codes per user per hour. */
export const VERIFICATION_CODES_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;
/** Same answer for an unknown e-mail, a wrong, used or expired code (no account enumeration). */
const codeInvalid = () =>
  new BadRequestException({
    code: 'VERIFICATION_CODE_INVALID',
    message: 'The code is incorrect or has expired. Request a new code.',
  });

const REFRESH_TOKEN_TTL_DAYS = 30;

/**
 * Refresh tokens are 256-bit random values, so a SHA-256 digest stores them
 * safely and lets us find them through the unique index on tokenHash (O(1)).
 */
const activationInvalid = () =>
  new BadRequestException({
    code: 'ACTIVATION_TOKEN_INVALID',
    message:
      'This activation link is invalid or has expired. Ask your university administrator for a new one.',
  });

export function hashRefreshToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);
  private readonly jwtExpiration: JwtSignOptions['expiresIn'];
  /** Compared against when the email is unknown, so login timing does not reveal accounts. */
  private readonly dummyPasswordHash: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly usersService: UsersService,
    configService: ConfigService,
    private readonly authTokens: AuthTokensService,
    private readonly accountEmail: AccountEmailService,
    private readonly universityIdentity: UniversityIdentityService,
    private readonly pendingRegistrations: PendingRegistrationsService,
  ) {
    this.jwtExpiration = configService.get<string>(
      'JWT_EXPIRATION',
      '1h',
    ) as JwtSignOptions['expiresIn'];
    const rounds = parseInt(
      configService.get<string>('BCRYPT_ROUNDS', '10'),
      10,
    );
    this.dummyPasswordHash = bcrypt.hashSync(
      'tammha-timing-placeholder',
      rounds,
    );
    this.emailVerificationRequired = readEmailVerificationRequired({
      EMAIL_VERIFICATION_REQUIRED: configService.get<string>(
        'EMAIL_VERIFICATION_REQUIRED',
      ),
      EMAIL_ENABLED: configService.get<string>('EMAIL_ENABLED'),
      NODE_ENV: configService.get<string>('NODE_ENV'),
    }).required;
  }

  /** The product flow needs a verified account e-mail (see JwtAuthGuard). */
  readonly emailVerificationRequired: boolean;

  /**
   * Public registration (STUDENT or SUPERVISOR). The account e-mail IS the university
   * e-mail: its domain must exactly match the selected university's allowlist
   * (effectiveEmailDomains); personal mailboxes (gmail.com, outlook.com …) and look-alike
   * domains are refused. The account starts PENDING_VERIFICATION: the 6-digit code is
   * sent to that address only, and nothing but the verification flow works until it is
   * entered (JwtAuthGuard). Unverified registrations are removed after 24 hours.
   */
  async register(registerDto: RegisterDto) {
    const { password, firstName, lastName } = registerDto;
    const email = normalizeEmailAddress(registerDto.email);
    const role = registerDto.role ?? UserRole.STUDENT;
    if (role !== UserRole.STUDENT && role !== UserRole.SUPERVISOR) {
      throw new BadRequestException(
        'ADMIN users cannot be created through public registration',
      );
    }
    const isSupervisor = role === UserRole.SUPERVISOR;
    // STUDENT: student number required. SUPERVISOR: no student number at all.
    const studentNumber = isSupervisor
      ? null
      : (registerDto.studentNumber ?? null);
    if (!isSupervisor && !studentNumber) {
      throw new BadRequestException({
        code: 'STUDENT_NUMBER_REQUIRED',
        message: 'Your university student ID (student number) is required',
      });
    }

    const university = await this.resolveRegistrationUniversity(registerDto);
    const allowedDomains = effectiveEmailDomains(university);
    const check = checkUniversityEmail(email, allowedDomains);
    if (!check.ok) throw universityEmailRejected(check);
    // a separate "university e-mail" must be the same address as the account e-mail
    if (
      registerDto.universityEmail &&
      normalizeEmailAddress(registerDto.universityEmail) !== email
    ) {
      throw new BadRequestException({
        code: 'UNIVERSITY_EMAIL_MISMATCH',
        message:
          'Register with your university e-mail as the account e-mail; a second address is not used.',
        details: {
          messageAr:
            'سجّل ببريدك الجامعي بريدًا للحساب؛ لا يُستخدم بريد ثانٍ.',
        },
      });
    }

    await this.assertEmailFree(email);
    if (studentNumber) {
      // an expired, unverified registration does not keep the student number
      const holder = await this.prisma.user.findUnique({
        where: {
          universityId_studentNumber: {
            universityId: university.id,
            studentNumber,
          },
        },
        select: { id: true },
      });
      if (holder) await this.pendingRegistrations.removeIfExpired(holder.id);
    }

    // STUDENT: the account e-mail is also the university e-mail, verified by the same code
    const pendingUniversityEmail = isSupervisor
      ? null
      : await this.universityIdentity.resolveForRegistration({
          accountEmail: email,
          studentNumber,
          accountEmailIsUniversityEmail: true,
          emailDomains: allowedDomains,
          requireUniversityEmail: true,
        });

    let user: User;
    try {
      user = await this.usersService.create({
        email,
        password,
        firstName,
        lastName,
        role,
        universityId: university.id,
        studentNumber,
        pendingUniversityEmail,
        preferredLanguage: registerDto.preferredLanguage ?? 'ar',
        // without the verification flow (local development, no e-mail provider) the
        // account works at once, as before
        status: this.emailVerificationRequired
          ? AccountStatus.PENDING_VERIFICATION
          : AccountStatus.ACTIVE,
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        const target = (error as { meta?: { target?: unknown } }).meta?.target;
        if (String(target).includes('studentNumber')) {
          throw new ConflictException({
            code: 'STUDENT_NUMBER_TAKEN',
            message:
              'This student number is already registered at this university',
          });
        }
        throw new ConflictException({
          code: 'EMAIL_ALREADY_REGISTERED',
          message: 'Email already registered',
        });
      }
      throw error;
    }

    // the 6-digit code goes to the approved university address only
    await this.sendVerificationEmail(user);

    const tokens = await this.generateTokens(user.id, user.email, user.role);
    return {
      user: toSafeUser(user),
      tokens,
      emailVerificationRequired: this.emailVerificationRequired,
    };
  }

  /**
   * 409 when the address already belongs to an account (as account e-mail or verified
   * university e-mail). An unverified registration older than 24 hours is removed first,
   * so an abandoned sign-up never blocks the real owner.
   */
  private async assertEmailFree(email: string, exceptUserId?: string) {
    const existing = await this.usersService.findByEmail(email);
    if (existing && existing.id !== exceptUserId) {
      const removed = await this.pendingRegistrations.removeIfExpired(
        existing.id,
      );
      if (!removed) {
        throw new ConflictException({
          code: 'EMAIL_ALREADY_REGISTERED',
          message: 'Email already registered',
          details: {
            messageAr: 'هذا البريد مسجّل مسبقًا. سجّل الدخول أو استعد كلمة المرور.',
          },
        });
      }
    }
    const asUniversityEmail = await this.prisma.user.findUnique({
      where: { universityEmail: email },
      select: { id: true },
    });
    if (asUniversityEmail && asUniversityEmail.id !== exceptUserId) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_REGISTERED',
        message: 'Email already registered',
        details: {
          messageAr: 'هذا البريد مسجّل مسبقًا. سجّل الدخول أو استعد كلمة المرور.',
        },
      });
    }
  }

  /**
   * The university of a new account: a listed university (universityId) or a typed name
   * that matches a listed university (English or Arabic). Universities that are not
   * listed are refused (400 UNIVERSITY_NOT_SUPPORTED): their official e-mail domain is not
   * known, so no address could be approved.
   */
  private async resolveRegistrationUniversity(dto: RegisterDto) {
    const select = {
      id: true,
      code: true,
      isActive: true,
      emailDomains: true,
    } as const;
    const inactive = () =>
      new BadRequestException(
        'universityId does not match an active university',
      );
    if (dto.universityId) {
      const row = await this.prisma.university.findUnique({
        where: { id: dto.universityId },
        select,
      });
      if (!row || !row.isActive) throw inactive();
      return row;
    }
    const name = normalizeUniversityName(dto.universityName ?? '');
    if (name.length < 3) {
      throw new BadRequestException({
        code: 'UNIVERSITY_REQUIRED',
        message: 'Select your university or type its name',
        details: { messageAr: 'اختر جامعتك.' },
      });
    }
    const listed = findCatalogUniversity(name);
    const row = listed
      ? await this.prisma.university.findUnique({
          where: { code: listed.code },
          select,
        })
      : await this.prisma.university.findUnique({ where: { name }, select });
    if (row?.isActive && effectiveEmailDomains(row).length > 0) return row;
    throw new BadRequestException({
      code: 'UNIVERSITY_NOT_SUPPORTED',
      message:
        'Registration is available for listed universities only. Select your university from the list, or contact support@tammha.site.',
      details: {
        messageAr:
          'التسجيل متاح للجامعات المدرجة فقط. اختر جامعتك من القائمة أو تواصل معنا عبر support@tammha.site.',
      },
    });
  }

  /** The effective e-mail allowlist of a user's university (empty when none). */
  private async allowedDomainsOfUser(universityId: string | null) {
    if (!universityId) return [];
    const university = await this.prisma.university.findUnique({
      where: { id: universityId },
      select: { code: true, emailDomains: true },
    });
    return university ? effectiveEmailDomains(university) : [];
  }

  /** ADMIN accounts are not tied to a university domain. */
  private async assertApprovedAccountEmail(user: User, email: string) {
    if (user.role === UserRole.ADMIN) return;
    const check = checkUniversityEmail(
      email,
      await this.allowedDomainsOfUser(user.universityId),
    );
    if (!check.ok) throw universityEmailRejected(check);
  }

  // ==========================================================
  // P16: e-mail verification and password reset
  // ==========================================================

  /** P17: e-mails a new 6-digit verification code (older codes stop working). */
  private async sendVerificationEmail(user: User, now = new Date()) {
    const code = await this.authTokens.issueCode(
      user.id,
      AuthTokenType.EMAIL_VERIFICATION,
      VERIFICATION_CODE_TTL_MS,
      this.prisma,
      now,
    );
    await this.accountEmail.sendVerificationCode(
      user.email,
      user.firstName,
      code,
      user.preferredLanguage,
    );
  }

  /**
   * Seconds until this user may receive another code: the 60-second cooldown, then the
   * hourly cap. 0 = a code can be sent now.
   */
  private async codeWaitSeconds(userId: string, now = new Date()) {
    const last = await this.authTokens.lastCodeIssuedAt(
      userId,
      AuthTokenType.EMAIL_VERIFICATION,
    );
    const cooldown = last
      ? last.getTime() + RESEND_COOLDOWN_MS - now.getTime()
      : 0;
    if (cooldown > 0) return Math.ceil(cooldown / 1000);
    const since = new Date(now.getTime() - HOUR_MS);
    const sent = await this.authTokens.countCodesSince(
      userId,
      AuthTokenType.EMAIL_VERIFICATION,
      since,
    );
    if (sent < VERIFICATION_CODES_PER_HOUR) return 0;
    // the oldest code of the last hour leaves the window first
    const recent = await this.prisma.authToken.findMany({
      where: {
        userId,
        type: AuthTokenType.EMAIL_VERIFICATION,
        attempts: { not: null },
        createdAt: { gte: since },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
      take: 1,
    });
    const freeAt = (recent[0]?.createdAt.getTime() ?? now.getTime()) + HOUR_MS;
    return Math.max(1, Math.ceil((freeAt - now.getTime()) / 1000));
  }

  /**
   * P17 public: verifies the account e-mail with the 6-digit code. Five wrong codes use
   * the code up. Unknown e-mail, wrong, expired or used code: the same 400.
   */
  async verifyEmailCode(email: string, code: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || !user.isActive) throw codeInvalid();
    if (user.emailVerifiedAt) {
      return {
        message: 'Your e-mail address is verified.',
        emailVerified: true,
      };
    }
    const result = await this.authTokens.checkCode(
      user.id,
      AuthTokenType.EMAIL_VERIFICATION,
      code,
    );
    if (result !== 'OK') throw codeInvalid();
    // a personal or unapproved address can never activate an account (older sign-ups)
    await this.assertApprovedAccountEmail(user, user.email);
    await this.activate(user.id);
    return { message: 'Your e-mail address is verified.', emailVerified: true };
  }

  /**
   * Marks the account e-mail verified and the account ACTIVE (idempotent), then verifies
   * the student's university e-mail when it is the same address.
   */
  private async activate(userId: string) {
    const now = new Date();
    await this.prisma.user.updateMany({
      where: { id: userId, emailVerifiedAt: null },
      data: { emailVerifiedAt: now },
    });
    await this.prisma.user.updateMany({
      where: { id: userId, status: AccountStatus.PENDING_VERIFICATION },
      data: { status: AccountStatus.ACTIVE },
    });
    await this.universityIdentity.promoteAccountEmail(userId);
  }

  /** true when the account's own e-mail may verify it (approved domain, or an ADMIN). */
  private async accountEmailApproved(user: User) {
    if (user.role === UserRole.ADMIN) return true;
    return checkUniversityEmail(
      user.email,
      await this.allowedDomainsOfUser(user.universityId),
    ).ok;
  }

  /**
   * P17 public: sends a new code. Always the same answer (no account enumeration);
   * retryAfterSeconds is the wait before the next request (60 s cooldown, 5 per hour).
   */
  async resendVerificationCode(email: string) {
    const generic = (retryAfterSeconds: number) => ({
      message:
        'If this e-mail belongs to an account that is not verified yet, a new code has been sent.',
      retryAfterSeconds,
      emailDelivery: this.accountEmail.deliveryState,
    });
    const user = await this.usersService.findByEmail(email);
    if (!user || !user.isActive || user.emailVerifiedAt) {
      return generic(RESEND_COOLDOWN_MS / 1000);
    }
    const wait = await this.codeWaitSeconds(user.id);
    if (wait > 0) return generic(wait);
    // codes only go to an approved university address (the user corrects it first)
    if (await this.accountEmailApproved(user)) await this.sendVerificationEmail(user);
    return generic(RESEND_COOLDOWN_MS / 1000);
  }

  /**
   * P17 public: an UNVERIFIED account moves to another address (e.g. a personal mailbox
   * when the university one drops our e-mails) and gets a new code there. Needs the
   * password. Supervisors stay on a university address of their university.
   */
  async changeUnverifiedEmail(
    currentEmail: string,
    password: string,
    newEmail: string,
  ) {
    const user = await this.usersService.findByEmail(currentEmail);
    const passwordOk = await this.usersService.validatePassword(
      password,
      user?.password ?? this.dummyPasswordHash,
    );
    if (!user || !passwordOk || !user.isActive) {
      throw new UnauthorizedException('Invalid email or password');
    }
    return this.applyUnverifiedEmailChange(user, newEmail);
  }

  /**
   * The signed-in (still unverified) user uses another e-mail address: the session already
   * proves who they are, so no password is asked.
   */
  async changeOwnUnverifiedEmail(userId: string, newEmail: string) {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user || !user.isActive) {
      throw new UnauthorizedException('Invalid session');
    }
    return this.applyUnverifiedEmailChange(user, newEmail);
  }

  private async applyUnverifiedEmailChange(user: User, newEmail: string) {
    if (user.emailVerifiedAt) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_VERIFIED',
        message: 'Your e-mail address is already verified',
      });
    }
    const target = normalizeEmailAddress(newEmail);
    if (target === user.email.toLowerCase()) {
      throw new BadRequestException({
        code: 'EMAIL_UNCHANGED',
        message: 'Enter a different e-mail address',
        details: { messageAr: 'اكتب بريدًا مختلفًا عن الحالي.' },
      });
    }
    // the new address must be an approved e-mail of the user's own university
    await this.assertApprovedAccountEmail(user, target);
    try {
      await this.assertEmailFree(target, user.id);
    } catch (error) {
      if (error instanceof ConflictException) {
        throw new ConflictException({
          code: 'EMAIL_TAKEN',
          message: 'This e-mail address is already used by another account',
          details: { messageAr: 'هذا البريد مستخدم في حساب آخر.' },
        });
      }
      throw error;
    }
    // each change sends a code: the hourly cap of verification codes still applies
    const since = new Date(Date.now() - HOUR_MS);
    const sent = await this.authTokens.countCodesSince(
      user.id,
      AuthTokenType.EMAIL_VERIFICATION,
      since,
    );
    if (sent >= VERIFICATION_CODES_PER_HOUR) {
      throw new HttpException(
        {
          code: 'VERIFICATION_RECENTLY_SENT',
          message:
            'Too many verification codes were sent. Please wait before trying again.',
          details: {
            retryAfterSeconds: await this.codeWaitSeconds(user.id),
            messageAr: 'أُرسل عدد كبير من الرموز. انتظر قليلًا ثم حاول مرة أخرى.',
          },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    let updated: User;
    try {
      updated = await this.prisma.$transaction(async (tx) => {
        // codes sent to the old address stop working
        await tx.authToken.updateMany({
          where: {
            userId: user.id,
            type: AuthTokenType.EMAIL_VERIFICATION,
            usedAt: null,
          },
          data: { usedAt: new Date() },
        });
        return tx.user.update({
          where: { id: user.id },
          data: {
            email: target,
            ...(this.emailVerificationRequired && {
              status: AccountStatus.PENDING_VERIFICATION,
            }),
            // a student's university e-mail follows the account e-mail
            ...(user.role === UserRole.STUDENT && {
              pendingUniversityEmail: target,
            }),
          },
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException({
          code: 'EMAIL_TAKEN',
          message: 'This e-mail address is already used by another account',
          details: { messageAr: 'هذا البريد مستخدم في حساب آخر.' },
        });
      }
      throw error;
    }
    await this.sendVerificationEmail(updated);
    return {
      message: 'A verification code has been sent to the new address.',
      email: updated.email,
      retryAfterSeconds: RESEND_COOLDOWN_MS / 1000,
      emailDelivery: this.accountEmail.deliveryState,
    };
  }

  /** Public: confirms the address behind a verification link. Idempotent per user. */
  async verifyEmail(token: string) {
    const userId = await this.authTokens.consume(
      token,
      AuthTokenType.EMAIL_VERIFICATION,
    );
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw codeInvalid();
    await this.assertApprovedAccountEmail(user, user.email);
    await this.activate(userId);
    return { message: 'Your e-mail address is verified.', emailVerified: true };
  }

  /** Authenticated: sends a new verification code (older codes stop working). */
  async resendVerification(userId: string) {
    const user = await this.usersService.findById(userId);
    if (!user) throw new UnauthorizedException('User not found');
    if (user.emailVerifiedAt) {
      throw new ConflictException({
        code: 'EMAIL_ALREADY_VERIFIED',
        message: 'Your e-mail address is already verified',
      });
    }
    await this.assertApprovedAccountEmail(user, user.email);
    const wait = await this.codeWaitSeconds(user.id);
    if (wait > 0) {
      throw new HttpException(
        {
          code: 'VERIFICATION_RECENTLY_SENT',
          message:
            'A verification code was just sent. Please wait before asking again.',
          details: { retryAfterSeconds: wait },
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    await this.sendVerificationEmail(user);
    return {
      message: 'A new verification code has been sent to your e-mail address.',
      retryAfterSeconds: RESEND_COOLDOWN_MS / 1000,
      emailDelivery: this.accountEmail.deliveryState,
    };
  }

  /**
   * Public: always the same answer, whether or not the e-mail belongs to an account
   * (no account enumeration). Inactive accounts get no link.
   */
  async forgotPassword(email: string) {
    const user = await this.usersService.findByEmail(email);
    if (user?.isActive) {
      const token = await this.authTokens.issue(
        user.id,
        AuthTokenType.PASSWORD_RESET,
      );
      await this.accountEmail.sendPasswordReset(
        user.email,
        user.firstName,
        token,
        user.preferredLanguage,
      );
    }
    return {
      message:
        'If an account exists for this e-mail, a password reset link has been sent.',
      emailDelivery: this.accountEmail.deliveryState,
    };
  }

  /**
   * Public: sets a new password with a valid reset token. All refresh tokens are revoked
   * (every device signs in again). Using the link also proves the e-mail address.
   */
  async resetPassword(token: string, newPassword: string) {
    const resetUserId = await this.prisma.$transaction(async (tx) => {
      const userId = await this.authTokens.consume(
        token,
        AuthTokenType.PASSWORD_RESET,
        tx,
      );
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || !user.isActive) {
        throw new BadRequestException({
          code: 'RESET_TOKEN_INVALID',
          message: 'This link is invalid or has expired. Request a new one.',
        });
      }
      // the link proves the mailbox; it activates the account only for an approved address
      const proves = !user.emailVerifiedAt && (await this.accountEmailApproved(user));
      await tx.user.update({
        where: { id: userId },
        data: {
          password: await this.usersService.hashPassword(newPassword),
          ...(proves && {
            emailVerifiedAt: new Date(),
            status: AccountStatus.ACTIVE,
          }),
        },
      });
      await tx.refreshToken.updateMany({
        where: { userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      await tx.authToken.updateMany({
        where: { userId, type: AuthTokenType.PASSWORD_RESET, usedAt: null },
        data: { usedAt: new Date() },
      });
      return userId;
    });
    this.logger.log(
      'Password reset completed; all sessions of the user were revoked',
    );
    // the reset link also proved the account e-mail, which may be the university e-mail
    await this.universityIdentity.promoteAccountEmail(resetUserId);
    return { message: 'Your password has been changed. Please sign in again.' };
  }

  /**
   * A SUPERVISOR account created by an ADMIN: the e-mailed link sets the first password
   * (and proves the e-mail). Single use, 7 days. 400 ACTIVATION_TOKEN_INVALID otherwise.
   */
  async activateAccount(token: string, newPassword: string) {
    await this.prisma.$transaction(async (tx) => {
      let userId: string;
      try {
        userId = await this.authTokens.consume(
          token,
          AuthTokenType.ACCOUNT_ACTIVATION,
          tx,
        );
      } catch {
        throw activationInvalid();
      }
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user || !user.isActive) throw activationInvalid();
      await tx.user.update({
        where: { id: userId },
        data: {
          password: await this.usersService.hashPassword(newPassword),
          emailVerifiedAt: user.emailVerifiedAt ?? new Date(),
          status: AccountStatus.ACTIVE,
        },
      });
      await tx.authToken.updateMany({
        where: { userId, type: AuthTokenType.ACCOUNT_ACTIVATION, usedAt: null },
        data: { usedAt: new Date() },
      });
    });
    return { message: 'Your account is active. You can sign in now.' };
  }

  /** Email + password login. Same error for unknown email and wrong password. */
  async login(loginDto: LoginDto) {
    const { email, password } = loginDto;

    const user = await this.usersService.findByEmail(email);
    const isPasswordValid = await this.usersService.validatePassword(
      password,
      user?.password ?? this.dummyPasswordHash,
    );
    if (!user || !isPasswordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }
    if (!user.isActive) {
      throw new UnauthorizedException('User account is inactive');
    }
    // the account type chosen on the sign-in page must be the account's own type
    // (administrators may sign in from either)
    if (
      loginDto.role &&
      user.role !== UserRole.ADMIN &&
      user.role !== loginDto.role
    ) {
      throw new ForbiddenException({
        code: 'LOGIN_ROLE_MISMATCH',
        message: 'Incorrect account type. Please try again.',
      });
    }

    const tokens = await this.generateTokens(user.id, user.email, user.role);
    return {
      user: toSafeUser(user),
      tokens,
      emailVerificationRequired: this.emailVerificationRequired,
    };
  }

  /**
   * Refresh token rotation: the presented token is revoked (atomically, once)
   * and a new access + refresh token pair is issued.
   */
  async refreshAccessToken(refreshToken: string) {
    if (!refreshToken) {
      throw new BadRequestException('Refresh token is required');
    }

    const record = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashRefreshToken(refreshToken) },
      include: { user: true },
    });

    if (record?.revokedAt) {
      // P14: a rotated token was presented again = it was probably stolen.
      // Revoke every active session of that user (OAuth 2.0 security BCP).
      await this.prisma.refreshToken.updateMany({
        where: { userId: record.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      this.logger.warn(
        `Refresh token reuse detected; all sessions revoked for user ${record.userId}`,
      );
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (!record || record.expiresAt <= new Date()) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    if (!record.user.isActive) {
      throw new UnauthorizedException('User account is inactive');
    }

    // Conditional revoke: if two requests use the same token at once, only one wins.
    const { count } = await this.prisma.refreshToken.updateMany({
      where: { id: record.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (count === 0) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    return this.generateTokens(
      record.user.id,
      record.user.email,
      record.user.role,
    );
  }

  /** Revokes all still-active refresh tokens of the user. */
  async logout(userId: string) {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return { message: 'Logout successful' };
  }

  private async generateTokens(
    userId: string,
    email: string,
    role: UserRole,
  ): Promise<AuthTokensDto> {
    const payload: JwtPayload = { sub: userId, email, role };
    const accessToken = this.jwtService.sign(payload, {
      expiresIn: this.jwtExpiration,
    });

    const rawRefreshToken = randomBytes(32).toString('hex');
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + REFRESH_TOKEN_TTL_DAYS);

    await this.prisma.refreshToken.create({
      data: { userId, tokenHash: hashRefreshToken(rawRefreshToken), expiresAt },
    });

    const decoded = this.jwtService.decode(accessToken) as {
      iat: number;
      exp: number;
    };
    return {
      accessToken,
      refreshToken: rawRefreshToken,
      expiresIn: decoded.exp - decoded.iat,
    };
  }
}
