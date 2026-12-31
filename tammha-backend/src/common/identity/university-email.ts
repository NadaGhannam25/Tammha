import {
  checkUniversityEmail,
  normalizeDomain,
  PERSONAL_EMAIL_DOMAINS,
} from './university-email-domains';

export { normalizeDomain, PERSONAL_EMAIL_DOMAINS };

/**
 * True when the e-mail's domain is EXACTLY one of the allowed domains (case and spaces
 * ignored). Subdomains only match when listed (student.um.edu.sa), so look-alike domains
 * (um.edu.sa.evil.com, fakeum.edu.sa) never match. An empty allowlist accepts nothing,
 * and personal providers (gmail.com, outlook.com …) are always refused. Callers pass the
 * university's effective allowlist (effectiveEmailDomains).
 */
export function emailDomainAllowed(
  email: string,
  domains: readonly string[] | null | undefined,
): boolean {
  return checkUniversityEmail(email, domains ?? []).ok;
}

/** True when domains are configured and the e-mail matches one of them. */
export function emailMatchesConfiguredDomain(
  email: string,
  domains: readonly string[] | null | undefined,
): boolean {
  return emailDomainAllowed(email, domains);
}

/** "n***@um.edu.sa" */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${email[0]}***${email.slice(at)}`;
}

/** "20****34" — keeps 2 characters at each end (less for short numbers). */
export function maskStudentNumber(value: string): string {
  if (value.length <= 4) return `${value[0]}${'*'.repeat(value.length - 1)}`;
  return `${value.slice(0, 2)}${'*'.repeat(value.length - 4)}${value.slice(-2)}`;
}
