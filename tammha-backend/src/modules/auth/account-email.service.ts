import {
  Inject,
  Injectable,
  Logger,
  OnApplicationShutdown,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EMAIL_SENDER, EmailSender } from '@/integrations/email/email.sender';
import { parseCorsOrigins } from '@/config/security.config';
import {
  emailDate,
  emailTime,
  EmailLanguage,
  emailLanguage,
  renderTammhaMail,
} from '@/common/email/email-layout';

export type EmailDeliveryState = 'ENABLED' | 'NOT_CONFIGURED';

/** Retry delays for a failed account e-mail (after the first, awaited attempt). */
const RETRY_DELAYS_MS = [10_000, 60_000];

/**
 * Account e-mails (verification, university e-mail verification, password reset)
 * through the EMAIL_SENDER port (SMTP when EMAIL_ENABLED=true).
 *
 * Links point at the frontend's static pages: <FRONTEND_ORIGIN>/verify-email.html?token=...,
 * /verify-university-email.html?token=..., /reset-password.html?token=... and
 * /activate-account.html?token=... (first CORS origin / localhost in development). The
 * frontend is plain HTML, so the page file names are part of the link.
 *
 * Why not the email_deliveries outbox: these links contain live single-use tokens, and
 * the database only keeps their SHA-256 digests. Queuing the e-mail body would store the
 * raw token. Instead they are sent after the request's database work is done (never
 * inside a transaction); a failure never fails the request, is logged with a short code
 * and retried twice in the background, and the user can always ask for a new link.
 *
 * Without a provider nothing is sent; for local development only DEV_LOG_EMAIL_LINKS=true
 * writes the link to the server log (refused when NODE_ENV=production). Delivery problems
 * are never reported to the caller in detail (that would reveal whether an account exists).
 */
@Injectable()
export class AccountEmailService implements OnApplicationShutdown {
  private readonly logger = new Logger('AccountEmail');
  private readonly frontendUrl: string;
  private readonly devLogLinks: boolean;
  /** sender of code e-mails: "Tammha <noreply@<domain of EMAIL_FROM>>" (or ACCOUNT_EMAIL_FROM) */
  private readonly codeFrom: string | undefined;
  private readonly retries = new Set<Promise<void>>();
  private readonly timers = new Set<NodeJS.Timeout>();

  constructor(
    config: ConfigService,
    @Optional() @Inject(EMAIL_SENDER) private readonly sender?: EmailSender,
  ) {
    const origins = parseCorsOrigins({
      FRONTEND_ORIGIN: config.get('FRONTEND_ORIGIN'),
      CORS_ORIGINS: config.get('CORS_ORIGINS'),
    });
    this.frontendUrl = origins[0] ?? 'http://localhost:5173';
    this.codeFrom = noReplyFrom(
      config.get<string>('ACCOUNT_EMAIL_FROM'),
      config.get<string>('EMAIL_FROM'),
    );
    this.devLogLinks =
      config.get<string>('NODE_ENV') !== 'production' &&
      /^(true|1|yes)$/i.test(config.get<string>('DEV_LOG_EMAIL_LINKS') ?? '');
  }

  get deliveryState(): EmailDeliveryState {
    return this.sender?.isEnabled() ? 'ENABLED' : 'NOT_CONFIGURED';
  }

  verificationLink(token: string) {
    return `${this.frontendUrl}/verify-email.html?token=${encodeURIComponent(token)}`;
  }

  universityEmailLink(token: string) {
    return `${this.frontendUrl}/verify-university-email.html?token=${encodeURIComponent(token)}`;
  }

  resetLink(token: string) {
    return `${this.frontendUrl}/reset-password.html?token=${encodeURIComponent(token)}`;
  }

  activationLink(token: string) {
    return `${this.frontendUrl}/activate-account.html?token=${encodeURIComponent(token)}`;
  }

  /** Account email templates are never persisted in the notification outbox (token safety). */
  private accountTemplate(
    purpose: 'activation' | 'verify' | 'university' | 'reset',
    name: string | null,
    tokenLink: string,
    language: EmailLanguage,
  ) {
    const copy = {
      activation: {
        ar: {
          subject: 'تممها | تفعيل حسابك كمشرف',
          body: 'تم إنشاء حساب مشرف لك في منصة تممها. لاستكمال التفعيل، يرجى تعيين كلمة مرور خاصة بحسابك. رابط التفعيل صالح لمدة 7 أيام ويُستخدم مرة واحدة فقط. إذا لم تتوقع هذه الرسالة، يمكنك تجاهلها.',
          button: 'تفعيل الحساب',
        },
        en: {
          subject: 'Tammha | Activate Your Supervisor Account',
          body: 'A supervisor account has been created for you on Tammha. Please set your account password to complete activation. This link is valid for 7 days and can only be used once. If you did not expect this email, you may ignore it.',
          button: 'Activate Account',
        },
      },
      verify: {
        ar: {
          subject: 'تممها | تأكيد بريدك الإلكتروني',
          body: 'شكرًا لتسجيلك في تممها. يرجى تأكيد بريدك الإلكتروني لاستكمال إعداد حسابك. رابط التأكيد صالح لمدة 24 ساعة. إذا لم تنشئ حسابًا في تممها، يمكنك تجاهل هذه الرسالة.',
          button: 'تأكيد البريد الإلكتروني',
        },
        en: {
          subject: 'Tammha | Verify Your Email Address',
          body: 'Thank you for registering with Tammha. Please verify your email address to complete your account setup. This link is valid for 24 hours. If you did not create an account, you may ignore this email.',
          button: 'Verify Email Address',
        },
      },
      university: {
        ar: {
          subject: 'تممها | تأكيد بريدك الجامعي',
          body: 'لإكمال التحقق من هويتك الجامعية، يرجى تأكيد أن هذا البريد الجامعي يعود إليك. رابط التأكيد صالح لمدة 24 ساعة. إذا لم تطلب إضافة هذا البريد إلى حساب في تممها، يمكنك تجاهل الرسالة.',
          button: 'تأكيد البريد الجامعي',
        },
        en: {
          subject: 'Tammha | Verify Your University Email',
          body: 'To complete your university identity verification, please confirm that this university email address belongs to you. This link is valid for 24 hours. If you did not request this, you may ignore the email.',
          button: 'Verify University Email',
        },
      },
      reset: {
        ar: {
          subject: 'تممها | إعادة تعيين كلمة المرور',
          body: 'تلقينا طلبًا لإعادة تعيين كلمة مرور حسابك في تممها. يمكنك اختيار كلمة مرور جديدة من خلال الزر أدناه. الرابط صالح لمدة 30 دقيقة ويُستخدم مرة واحدة فقط. إذا لم تطلب ذلك، يمكنك تجاهل الرسالة وستبقى كلمة مرورك الحالية كما هي.',
          button: 'إعادة تعيين كلمة المرور',
        },
        en: {
          subject: 'Tammha | Reset Your Password',
          body: 'We received a request to reset your Tammha password. Use the button below to create a new password. This link is valid for 30 minutes and can only be used once. If you did not request this, you can safely ignore this email; your password will remain unchanged.',
          button: 'Reset Password',
        },
      },
    }[purpose][language];
    return renderTammhaMail({
      language,
      recipientName: name,
      subject: copy.subject,
      body: copy.body,
      buttonLabel: copy.button,
      actionUrl: tokenLink,
    });
  }

  /** SUPERVISOR account created by an ADMIN: choose the first password. */
  async sendAccountActivation(
    to: string,
    name: string | null,
    token: string,
    preferredLanguage: string = 'ar',
  ) {
    const link = this.activationLink(token);
    await this.deliver(to, 'account activation', {
      ...this.accountTemplate(
        'activation',
        name,
        link,
        emailLanguage(preferredLanguage),
      ),
      link,
    });
  }

  async sendVerification(
    to: string,
    name: string | null,
    token: string,
    preferredLanguage: string = 'ar',
  ) {
    const link = this.verificationLink(token);
    await this.deliver(to, 'verification', {
      ...this.accountTemplate(
        'verify',
        name,
        link,
        emailLanguage(preferredLanguage),
      ),
      link,
    });
  }

  async sendUniversityEmailVerification(
    to: string,
    name: string | null,
    token: string,
    preferredLanguage: string = 'ar',
  ) {
    const link = this.universityEmailLink(token);
    await this.deliver(to, 'university e-mail verification', {
      ...this.accountTemplate(
        'university',
        name,
        link,
        emailLanguage(preferredLanguage),
      ),
      link,
    });
  }

  async sendPasswordReset(
    to: string,
    name: string | null,
    token: string,
    preferredLanguage: string = 'ar',
  ) {
    const link = this.resetLink(token);
    await this.deliver(to, 'password reset', {
      ...this.accountTemplate(
        'reset',
        name,
        link,
        emailLanguage(preferredLanguage),
      ),
      link,
    });
  }

  /**
   * P17: the 6-digit code that verifies the account e-mail (valid 10 minutes). No links,
   * no buttons: university mailboxes (Microsoft 365) silently drop link e-mails.
   */
  async sendVerificationCode(
    to: string,
    name: string | null,
    code: string,
    preferredLanguage: string = 'ar',
  ) {
    const language = emailLanguage(preferredLanguage);
    const copy =
      language === 'ar'
        ? {
            subject: 'تممها | رمز التحقق',
            body: 'استخدم الرمز التالي لتأكيد بريدك الإلكتروني في تممها:',
            codeNote:
              'الرمز صالح لمدة 10 دقائق ويُستخدم مرة واحدة.\nإذا لم تطلب هذا الرمز، تجاهل هذه الرسالة.',
          }
        : {
            subject: 'Tammha | Verification code',
            body: 'Use this code to verify your e-mail address on Tammha:',
            codeNote:
              'The code is valid for 10 minutes and can be used once.\nIf you did not request it, ignore this e-mail.',
          };
    await this.deliver(
      to,
      'verification code',
      {
        ...renderTammhaMail({ language, recipientName: name, code, ...copy }),
        link: `code ${code}`,
      },
      this.codeFrom,
    );
  }

  /** 6-digit code that confirms deleting the account (valid 15 minutes). */
  async sendAccountDeletionCode(
    to: string,
    name: string | null,
    code: string,
    preferredLanguage: string = 'ar',
  ) {
    const language = emailLanguage(preferredLanguage);
    const copy =
      language === 'ar'
        ? {
            subject: 'تممها | رمز تأكيد حذف الحساب',
            body: 'تلقينا طلبًا لحذف حسابك في منصة تممها نهائيًا. لإتمام الطلب، استخدم رمز التأكيد التالي:',
            codeNote:
              'الرمز صالح لمدة 15 دقيقة ويُستخدم مرة واحدة. بعد إدخاله يُحذف الحساب نهائيًا ولا يمكن استرجاعه.\nإذا لم تطلب ذلك، تجاهل هذه الرسالة وغيّر كلمة المرور.',
          }
        : {
            subject: 'Tammha | Account deletion code',
            body: 'We received a request to permanently delete your Tammha account. To complete it, use this confirmation code:',
            codeNote:
              'The code is valid for 15 minutes and can be used once. Once entered, the account is deleted permanently and cannot be restored.\nIf you did not request this, ignore this email and change your password.',
          };
    await this.deliver(to, 'account deletion code', {
      ...renderTammhaMail({ language, recipientName: name, code, ...copy }),
      link: `code ${code}`,
    });
  }

  /** 6-digit code that confirms deleting a project (sent to its owner). */
  async sendProjectDeletionCode(
    to: string,
    name: string | null,
    projectName: string,
    code: string,
    preferredLanguage: string = 'ar',
  ) {
    const language = emailLanguage(preferredLanguage);
    const copy =
      language === 'ar'
        ? {
            subject: 'تممها | رمز تأكيد حذف المشروع',
            body: `تلقينا طلبًا لحذف مشروع "${projectName}" نهائيًا من منصة تممها. لإتمام الطلب، استخدم رمز التأكيد التالي:`,
            codeNote:
              'الرمز صالح لمدة 15 دقيقة ويُستخدم مرة واحدة. بعد إدخال الرمز يُحذف المشروع نهائيًا ولا يمكن استرجاعه.\nإذا لم تطلب ذلك، تجاهل هذه الرسالة.',
          }
        : {
            subject: 'Tammha | Project deletion code',
            body: `We received a request to permanently delete the project "${projectName}" from Tammha. To complete it, use this confirmation code:`,
            codeNote:
              'The code is valid for 15 minutes and can be used once. Once the code is entered, the project is deleted permanently and cannot be restored.\nIf you did not request this, ignore this email.',
          };
    await this.deliver(to, 'project deletion code', {
      ...renderTammhaMail({ language, recipientName: name, code, ...copy }),
      link: `code ${code}`,
    });
  }

  /** Sent to every student of the team after their project was deleted. */
  async sendProjectDeleted(
    to: string,
    name: string | null,
    projectName: string,
    deletedByName: string,
    preferredLanguage: string = 'ar',
  ) {
    const language = emailLanguage(preferredLanguage);
    // QA 49: a formal notice with a details table (project, date, time, requested by)
    const at = new Date();
    const details: Array<[string, string]> =
      language === 'ar'
        ? [
            ['المشروع', `"${projectName}"`],
            ['تاريخ الحذف', emailDate(at, language)],
            ['الوقت', emailTime(at, language)],
            ['بطلب من', deletedByName],
          ]
        : [
            ['Project', `"${projectName}"`],
            ['Deleted on', emailDate(at, language)],
            ['Time', emailTime(at, language)],
            ['Requested by', deletedByName],
          ];
    const copy =
      language === 'ar'
        ? {
            subject: 'تممها | إشعار بحذف مشروع',
            body: 'نفيدكم بأنه تم حذف المشروع التالي من منصة تممها، بعد تأكيد الطلب برمز التحقق المرسل إلى صاحب الطلب:',
            details,
            afterBody:
              'ونحيطكم علمًا بأن هذا الإجراء نهائي، ولا يمكن استعادة المشروع أو أيٍّ من بياناته بعد حذفه.\n' +
              'لأي استفسار بخصوص هذا الإجراء، يُرجى التواصل مع صاحب الطلب أو مع فريق الدعم عبر البريد الإلكتروني: support@tammha.site\n\n' +
              'مع خالص التحية،\nفريق تممها',
          }
        : {
            subject: 'Tammha | Project deletion notice',
            body: 'The following project was deleted from Tammha, after the request was confirmed with the verification code sent to the requester:',
            details,
            afterBody:
              'Please note that this action is final; the project and its data cannot be restored.\n' +
              'For any question about this action, contact the requester or the support team at support@tammha.site.\n\n' +
              'Kind regards,\nThe Tammha team',
          };
    await this.deliver(to, 'project deleted', {
      ...renderTammhaMail({ language, recipientName: name, ...copy }),
      link: '',
    });
  }

  /** Sent after the account was deleted (to the address it had). */
  async sendAccountDeleted(
    to: string,
    name: string | null,
    preferredLanguage: string = 'ar',
  ) {
    const language = emailLanguage(preferredLanguage);
    const copy =
      language === 'ar'
        ? {
            subject: 'تممها | تأكيد حذف الحساب',
            body:
              'نؤكد لك أنه تم حذف حسابك في منصة تممها، وحذف جميع بياناتك الشخصية، بناءً على طلبك.\n\n' +
              'نشكرك على ثقتك بتممها ومشاركتك معنا خلال رحلة مشروع التخرج، ونتمنى لك دوام التوفيق والنجاح في مسيرتك الأكاديمية والمهنية.\n\n' +
              'يسعدنا انضمامك إلى تممها مجددًا في أي وقت.',
          }
        : {
            subject: 'Tammha | Account deletion confirmed',
            body:
              'This is to confirm that your Tammha account and all of your personal data have been deleted, as you requested.\n\n' +
              'Thank you for trusting Tammha during your graduation project journey. We wish you continued success in your academic and professional path.\n\n' +
              'You are welcome to join Tammha again at any time.',
          };
    await this.deliver(to, 'account deleted', {
      ...renderTammhaMail({ language, recipientName: name, ...copy }),
      link: '',
    });
  }

  private async deliver(
    to: string,
    purpose: string,
    mail: { subject: string; text: string; html: string; link: string },
    from?: string,
  ) {
    if (this.sender?.isEnabled()) {
      const message = {
        to,
        ...(from ? { from } : {}),
        subject: mail.subject,
        text: mail.text,
        html: mail.html,
        tags: [purpose.replace(/\s+/g, '-')],
      };
      if (await this.attempt(message, purpose, 1)) return;
      // retried in the background; the request has already succeeded
      const retry = this.retryLater(message, purpose).finally(() =>
        this.retries.delete(retry),
      );
      this.retries.add(retry);
      return;
    }
    if (this.devLogLinks && mail.link) {
      // development only (refused in production by the env validation)
      this.logger.log(`[DEV_LOG_EMAIL_LINKS] ${purpose} link: ${mail.link}`);
    }
  }

  private async attempt(
    message: {
      to: string;
      from?: string;
      subject: string;
      text: string;
      html: string;
      tags: string[];
    },
    purpose: string,
    attempt: number,
  ): Promise<boolean> {
    try {
      await this.sender!.send(message);
      return true;
    } catch (error) {
      const e = error as { code?: string; name?: string };
      this.logger.warn(
        `${purpose} e-mail attempt ${attempt} not sent (${e?.code ?? e?.name ?? 'error'})`,
      );
      return false;
    }
  }

  private async retryLater(
    message: {
      to: string;
      from?: string;
      subject: string;
      text: string;
      html: string;
      tags: string[];
    },
    purpose: string,
  ) {
    for (let i = 0; i < RETRY_DELAYS_MS.length; i++) {
      await new Promise<void>((resolve) => {
        const t = setTimeout(() => {
          this.timers.delete(t);
          resolve();
        }, RETRY_DELAYS_MS[i]);
        t.unref?.();
        this.timers.add(t);
      });
      if (await this.attempt(message, purpose, i + 2)) return;
    }
    this.logger.warn(
      `${purpose} e-mail failed after ${RETRY_DELAYS_MS.length + 1} attempts`,
    );
  }

  /** Background retries still waiting (tests). */
  get pendingRetries(): number {
    return this.retries.size;
  }

  onApplicationShutdown() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

/**
 * "Tammha <noreply@tammha.site>" from EMAIL_FROM's domain (ACCOUNT_EMAIL_FROM wins).
 * undefined: use the sender's default address.
 */
export function noReplyFrom(
  explicit: string | undefined,
  emailFrom: string | undefined,
): string | undefined {
  if (explicit && explicit.trim()) return explicit.trim();
  const m = /@([A-Za-z0-9.-]+\.[A-Za-z]{2,})>?\s*$/.exec(emailFrom ?? '');
  return m ? `Tammha <noreply@${m[1]}>` : undefined;
}
