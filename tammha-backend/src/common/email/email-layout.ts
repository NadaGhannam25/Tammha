/** Shared RTL/LTR transactional email template using Tammha's approved banner. */
export type EmailLanguage = 'ar' | 'en';
/** The SMTP adapter attaches the real PNG under this content ID. */
export const TAMMHA_EMAIL_BANNER_CID = 'tammha-banner@tammha.site';

export function emailLanguage(value: unknown): EmailLanguage {
  return value === 'en' ? 'en' : 'ar';
}

export function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** Only allow http(s) destination links. The trusted caller supplies the origin. */
export function emailActionUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:')
      return parsed.toString();
  } catch {
    // Omit invalid URLs instead of rendering them in email HTML.
  }
  return '';
}

export function renderTammhaMail(input: {
  language: EmailLanguage;
  subject: string;
  body: string;
  recipientName?: string | null;
  buttonLabel?: string;
  actionUrl?: string;
  /** a one-time code shown large under the body (no link) */
  code?: string;
  /** text under the code (validity, "ignore if not you") */
  codeNote?: string;
  /** QA 49: label/value rows shown as a small table under the body (meeting, deletion…) */
  details?: Array<[string, string]>;
  /** QA 49: a paragraph after the details table (closing lines) */
  afterBody?: string;
}): { subject: string; text: string; html: string } {
  const { language, body } = input;
  const ar = language === 'ar';
  const direction = ar ? 'rtl' : 'ltr';
  const align = ar ? 'right' : 'left';
  const subject = input.subject.replace(/[\r\n]/g, ' ').slice(0, 200);
  const name = input.recipientName?.trim().slice(0, 120) ?? '';
  const greeting = ar
    ? `مرحبًا${name ? ` ${name}` : ''}،`
    : `Hello${name ? ` ${name}` : ''},`;
  const footer = ar
    ? 'هذه رسالة آلية من منصة تممها بخصوص حسابك أو مشروعك.\n© 2026 تممها. جميع الحقوق محفوظة.'
    : 'This is an automated email from Tammha about your account or project.\n© 2026 Tammha. All rights reserved.';
  const link = input.actionUrl ? emailActionUrl(input.actionUrl) : '';
  const label = input.buttonLabel ?? (ar ? 'الدخول إلى تممها' : 'Open Tammha');
  const backup = ar
    ? 'إذا لم يعمل الزر، استخدم الرابط التالي:'
    : 'If the button does not work, use this link:';
  const textCode = input.code
    ? `\n\n${input.code}${input.codeNote ? `\n\n${input.codeNote}` : ''}`
    : '';
  const rows = (input.details ?? []).filter(([k, v]) => k && v);
  const textRows = rows.length
    ? `\n\n${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}`
    : '';
  const after = input.afterBody?.trim() ?? '';
  const text = `${greeting}\n\n${body}${textRows}${after ? `\n\n${after}` : ''}${textCode}${link ? `\n\n${label}: ${link}\n${backup}\n${link}` : ''}\n\n${footer}`;
  const safeLink = escapeEmailHtml(link);
  const linkBlock = link
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:22px 0 16px;border-collapse:collapse"><tr><td align="center" style="padding:19px 12px;background:#f1f6ff;border:1px solid #e4edfb;border-radius:8px"><table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:separate"><tr><td align="center" bgcolor="#0958bb" style="background:#0958bb;border-radius:6px"><a href="${safeLink}" target="_blank" style="display:inline-block;padding:11px 24px;color:#ffffff;font-family:Tahoma,Arial,sans-serif;font-weight:700;font-size:14px;line-height:20px;text-decoration:none">${escapeEmailHtml(label)}</a></td></tr></table></td></tr></table>` +
      `<p style="margin:0;color:#5d6571;font-size:11px;line-height:1.75;overflow-wrap:anywhere">${escapeEmailHtml(backup)} <a href="${safeLink}" style="color:#0958bb;text-decoration:underline;word-break:break-all">${safeLink}</a></p>`
    : '';
  const renderedBody = escapeEmailHtml(body).replace(/\n/g, '<br>');
  const detailsBlock = rows.length
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:14px 0 4px;border-collapse:collapse">` +
      rows
        .map(
          ([k, v]) =>
            `<tr><td style="padding:4px 0;padding-${ar ? 'left' : 'right'}:22px;color:#687589;font-size:13px;line-height:1.8;white-space:nowrap;vertical-align:top">${escapeEmailHtml(k)}</td><td style="padding:4px 0;color:#202b3e;font-size:13px;line-height:1.8;font-weight:700">${escapeEmailHtml(v)}</td></tr>`,
        )
        .join('') +
      `</table>`
    : '';
  const afterBlock = after
    ? `<p style="color:#293447;font-size:14px;line-height:2;margin:12px 0 0">${escapeEmailHtml(after).replace(/\n/g, '<br>')}</p>`
    : '';
  const code = (input.code ?? '').replace(/[^0-9A-Za-z]/g, '').slice(0, 12);
  const codeBlock = code
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="margin:22px 0 14px;border-collapse:collapse"><tr><td align="center" style="padding:24px 12px;background:#f1f6ff;border:1px solid #e4edfb;border-radius:8px;text-align:center"><span dir="ltr" style="display:inline-block;font-family:Tahoma,Arial,sans-serif;font-size:40px;line-height:48px;font-weight:700;letter-spacing:12px;color:#132c55">${escapeEmailHtml(code)}</span></td></tr></table>` +
      (input.codeNote
        ? `<p style="margin:0;color:#5d6571;font-size:12px;line-height:1.9;text-align:center">${escapeEmailHtml(input.codeNote).replace(/\n/g, '<br>')}</p>`
        : '')
    : '';
  const html =
    `<!doctype html><html lang="${language}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"></head>` +
    `<body style="margin:0;padding:20px 8px;background:#f2f4f8;color:#202b3e;font-family:Tahoma,Arial,sans-serif">` +
    `<table role="presentation" cellspacing="0" cellpadding="0" border="0" width="100%" style="margin:0 auto;max-width:600px;border-collapse:separate;background:#ffffff;border:1px solid #e0e5ed">` +
    `<tr><td style="padding:0;background:#064394"><img src="cid:${TAMMHA_EMAIL_BANNER_CID}" alt="تممها - TAMMHA" width="600" style="display:block;width:100%;max-width:600px;height:auto;border:0;outline:none;text-decoration:none"></td></tr>` +
    `<tr><td dir="${direction}" align="${align}" style="padding:27px 32px 30px;text-align:${align};direction:${direction}">` +
    `<h1 style="color:#132c55;font-size:18px;font-weight:700;line-height:1.55;margin:0 0 21px">${escapeEmailHtml(subject)}</h1>` +
    `<p style="color:#293447;font-size:14px;line-height:1.95;margin:0 0 13px">${escapeEmailHtml(greeting)}</p>` +
    `<p style="color:#293447;font-size:14px;line-height:2;margin:0">${renderedBody}</p>${detailsBlock}${afterBlock}${codeBlock}${linkBlock}</td></tr>` +
    `<tr><td align="center" style="padding:19px 22px;background:#f8fafc;border-top:1px solid #e6ebf2;text-align:center;color:#687589;font-size:11px;line-height:1.85">${escapeEmailHtml(footer).replace(/\n/g, '<br>')}</td></tr>` +
    `</table></body></html>`;
  return { subject, text, html };
}

/** QA 49: Gregorian date in Saudi time, e.g. "الخميس، 10 ديسمبر 2026" / "Thursday, 10 December 2026". */
export function emailDate(raw: string | Date | null | undefined, language: EmailLanguage): string {
  if (!raw) return '';
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat(language === 'ar' ? 'ar-u-ca-gregory-nu-latn' : 'en-GB', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Riyadh',
  }).format(d);
}

/** QA 49: time in Saudi time, e.g. "10:00 صباحًا (بتوقيت السعودية)" / "10:00 AM (Saudi time)". */
export function emailTime(raw: string | Date | null | undefined, language: EmailLanguage): string {
  if (!raw) return '';
  const d = raw instanceof Date ? raw : new Date(raw);
  if (Number.isNaN(d.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    hour: 'numeric',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZone: 'Asia/Riyadh',
  }).formatToParts(d);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? 0);
  const m = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return language === 'ar'
    ? `${h12}:${m} ${h < 12 ? 'صباحًا' : 'مساءً'} (بتوقيت السعودية)`
    : `${h12}:${m} ${h < 12 ? 'AM' : 'PM'} (Saudi time)`;
}

/** QA 49: "30 دقيقة" / "1 ساعة و15 دقيقة" — "30 minutes". */
export function emailDuration(minutes: unknown, language: EmailLanguage): string {
  const n = Math.round(Number(minutes));
  if (!Number.isFinite(n) || n <= 0) return '';
  const h = Math.floor(n / 60), m = n % 60;
  if (language === 'ar') {
    const hh = h === 1 ? 'ساعة' : h === 2 ? 'ساعتان' : h > 0 ? `${h} ساعات` : '';
    const mm = m > 0 ? `${m} دقيقة` : '';
    return [hh, mm].filter(Boolean).join(' و');
  }
  const hh = h > 0 ? `${h} hour${h > 1 ? 's' : ''}` : '';
  const mm = m > 0 ? `${m} minute${m > 1 ? 's' : ''}` : '';
  return [hh, mm].filter(Boolean).join(' ');
}
