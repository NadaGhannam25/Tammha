/**
 * Central allowlist of official university e-mail domains (students and staff).
 *
 * Matching is EXACT: "student.um.edu.sa" is allowed only because it is listed, and
 * "um.edu.sa.evil.com", "um-edu-sa.com" or "fakeum.edu.sa" never match. A university's
 * effective allowlist is this list plus the domains an operator stored on its row
 * (universities.emailDomains, `npm run university:create -- --email-domains a,b`).
 * A university with no domain in either place cannot accept new accounts until one is
 * configured: personal or unknown domains are never accepted.
 *
 * Keys are the university codes of the registration catalogue (saudi-universities.ts).
 */
export const UNIVERSITY_EMAIL_DOMAINS: Readonly<Record<string, readonly string[]>> = {
  // ---- Public universities ----
  KSU: ['ksu.edu.sa', 'student.ksu.edu.sa'],
  KAU: ['kau.edu.sa', 'stu.kau.edu.sa'],
  KFUPM: ['kfupm.edu.sa'],
  IMSIU: ['imamu.edu.sa', 'sm.imamu.edu.sa'],
  UQU: ['uqu.edu.sa', 'st.uqu.edu.sa'],
  IUM: ['iu.edu.sa', 'stu.iu.edu.sa'],
  KFU: ['kfu.edu.sa', 'student.kfu.edu.sa'],
  KKU: ['kku.edu.sa'],
  QU: ['qu.edu.sa'],
  TAIBAHU: ['taibahu.edu.sa'],
  TU: ['tu.edu.sa', 'students.tu.edu.sa'],
  UOH: ['uoh.edu.sa'],
  JAZANU: ['jazanu.edu.sa', 'stu.jazanu.edu.sa'],
  JU: ['ju.edu.sa'],
  BU: ['bu.edu.sa', 'stu.bu.edu.sa'],
  UT: ['ut.edu.sa', 'stu.ut.edu.sa'],
  NU: ['nu.edu.sa'],
  NBU: ['nbu.edu.sa'],
  PNU: ['pnu.edu.sa'],
  IAU: ['iau.edu.sa'],
  PSAU: ['psau.edu.sa', 'std.psau.edu.sa'],
  SHU: ['su.edu.sa'],
  MJU: ['mu.edu.sa', 's.mu.edu.sa'],
  SEU: ['seu.edu.sa'],
  UJ: ['uj.edu.sa'],
  UB: ['ub.edu.sa'],
  UHB: ['uhb.edu.sa'],
  'KSAU-HS': ['ksau-hs.edu.sa'],
  KAUST: ['kaust.edu.sa'],
  NAUSS: ['nauss.edu.sa'],
  // ---- Private universities ----
  UM: ['um.edu.sa', 'student.um.edu.sa'],
  PSU: ['psu.edu.sa'],
  ALFAISAL: ['alfaisal.edu'],
  EFFAT: ['effatuniversity.edu.sa', 'effat.edu.sa'],
  DAH: ['dah.edu.sa'],
  PMU: ['pmu.edu.sa'],
  YU: ['yu.edu.sa'],
  DAU: ['dau.edu.sa'],
  REU: ['riyadh.edu.sa'],
  UBT: ['ubt.edu.sa'],
  AOU: ['arabou.edu.sa', 'aou.edu.sa'],
  SRU: ['sr.edu.sa'],
  UPM: ['upm.edu.sa'],
  UOM: ['uom.edu.sa'],
};

/** Personal mailbox providers: never accepted, whatever a configuration says. */
export const PERSONAL_EMAIL_DOMAINS: readonly string[] = [
  'gmail.com',
  'googlemail.com',
  'hotmail.com',
  'hotmail.sa',
  'outlook.com',
  'outlook.sa',
  'live.com',
  'live.sa',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'yandex.com',
  'yandex.ru',
  'zoho.com',
  'tutanota.com',
  'hey.com',
  'qq.com',
  '163.com',
];

/** Big personal providers that also run country domains (yahoo.co.uk, hotmail.fr …). */
const PERSONAL_PROVIDER_LABELS = new Set([
  'gmail',
  'googlemail',
  'hotmail',
  'outlook',
  'live',
  'yahoo',
  'icloud',
  'protonmail',
  'proton',
  'aol',
  'gmx',
  'yandex',
]);

/** "@Um.Edu.Sa" / ".um.edu.sa" / " um.edu.sa " -> "um.edu.sa" */
export function normalizeDomain(domain: string): string {
  return String(domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[@.]+/, '')
    .replace(/\.+$/, '');
}

/** " Name@Um.Edu.Sa " -> "name@um.edu.sa" */
export function normalizeEmailAddress(email: string): string {
  return String(email ?? '')
    .trim()
    .toLowerCase();
}

/** Domain part of a well-formed address, normalised; null when malformed. */
export function emailDomainOf(email: string): string | null {
  const value = normalizeEmailAddress(email);
  if (!/^[^\s@]+@[^\s@]+$/.test(value)) return null;
  const domain = normalizeDomain(value.slice(value.lastIndexOf('@') + 1));
  // labels: letters, digits, hyphens; at least one dot; no empty labels
  if (!/^(?=.{3,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(domain)) {
    return null;
  }
  return domain;
}

export function isPersonalEmailDomain(domain: string): boolean {
  const d = normalizeDomain(domain);
  if (PERSONAL_EMAIL_DOMAINS.includes(d)) return true;
  return PERSONAL_PROVIDER_LABELS.has(d.split('.')[0]);
}

/**
 * The allowlist of one university: catalogue domains for its code plus the operator's
 * domains on the row. Normalised, deduplicated; personal providers are dropped even if an
 * operator typed one by mistake.
 */
export function effectiveEmailDomains(university: {
  code?: string | null;
  emailDomains?: readonly string[] | null;
}): string[] {
  const code = (university.code ?? '').trim().toUpperCase();
  const all = [
    ...(UNIVERSITY_EMAIL_DOMAINS[code] ?? []),
    ...(university.emailDomains ?? []),
  ]
    .map(normalizeDomain)
    .filter((d) => d && !isPersonalEmailDomain(d));
  return [...new Set(all)];
}

export type UniversityEmailCheck =
  | { ok: true; email: string; domain: string }
  | {
      ok: false;
      code:
        | 'INVALID_EMAIL'
        | 'PERSONAL_EMAIL_NOT_ALLOWED'
        | 'UNIVERSITY_EMAIL_DOMAINS_NOT_CONFIGURED'
        | 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH';
      allowedDomains: string[];
    };

/**
 * Validates an address against an allowlist with exact domain matching (case and
 * surrounding spaces ignored).
 */
export function checkUniversityEmail(
  email: string,
  allowedDomains: readonly string[],
): UniversityEmailCheck {
  const allowed = [...new Set(allowedDomains.map(normalizeDomain).filter(Boolean))];
  const domain = emailDomainOf(email);
  if (!domain) return { ok: false, code: 'INVALID_EMAIL', allowedDomains: allowed };
  if (isPersonalEmailDomain(domain)) {
    return { ok: false, code: 'PERSONAL_EMAIL_NOT_ALLOWED', allowedDomains: allowed };
  }
  if (allowed.length === 0) {
    return {
      ok: false,
      code: 'UNIVERSITY_EMAIL_DOMAINS_NOT_CONFIGURED',
      allowedDomains: allowed,
    };
  }
  if (!allowed.includes(domain)) {
    return { ok: false, code: 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH', allowedDomains: allowed };
  }
  return { ok: true, email: normalizeEmailAddress(email), domain };
}

/** Arabic and English wording of every rejection (API errors and the frontend). */
export const UNIVERSITY_EMAIL_MESSAGES: Record<
  Exclude<UniversityEmailCheck, { ok: true }>['code'],
  { en: string; ar: string }
> = {
  INVALID_EMAIL: {
    en: 'Enter a valid e-mail address.',
    ar: 'أدخل بريدًا إلكترونيًا صحيحًا.',
  },
  PERSONAL_EMAIL_NOT_ALLOWED: {
    en: 'Personal e-mail addresses (Gmail, Outlook, Hotmail, Yahoo, iCloud …) are not accepted. Use your official university e-mail.',
    ar: 'لا يُقبل البريد الشخصي (Gmail وOutlook وHotmail وYahoo وiCloud وغيرها). استخدم بريدك الجامعي الرسمي.',
  },
  UNIVERSITY_EMAIL_DOMAINS_NOT_CONFIGURED: {
    en: 'Registration is not available for this university yet because its official e-mail domain is not configured. Contact support@tammha.site.',
    ar: 'التسجيل غير متاح لهذه الجامعة حاليًا لعدم إعداد نطاق بريدها الرسمي. تواصل معنا عبر support@tammha.site.',
  },
  UNIVERSITY_EMAIL_DOMAIN_MISMATCH: {
    en: 'This e-mail does not belong to the selected university. Use your official e-mail of that university.',
    ar: 'هذا البريد لا يتبع الجامعة المختارة. استخدم بريدك الرسمي التابع لها.',
  },
};
