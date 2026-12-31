import { BadRequestException } from '@nestjs/common';
import {
  UNIVERSITY_EMAIL_MESSAGES,
  UniversityEmailCheck,
} from './university-email-domains';

/**
 * 400 for a rejected university e-mail. `message` is English (API default),
 * `details.messageAr` the Arabic wording; `details.allowedDomains` lists the accepted
 * domains so the form can show them.
 */
export function universityEmailRejected(
  check: Exclude<UniversityEmailCheck, { ok: true }>,
) {
  const text = UNIVERSITY_EMAIL_MESSAGES[check.code];
  return new BadRequestException({
    code: check.code,
    message: text.en,
    details: { allowedDomains: check.allowedDomains, messageAr: text.ar },
  });
}
