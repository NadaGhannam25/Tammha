import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { AuthTokenType } from '@prisma/client';
import { PrismaService } from './prisma/prisma.service';
import { configureApp } from './app.setup';
import {
  createInMemoryPrisma,
  InMemoryPrisma,
} from './testing/in-memory-prisma';
import { applyTestEnv } from './testing/test-env';
import { FakeStorageService } from './testing/fake-storage';
import { FakeEmailSender } from './testing/fake-email-sender';
import { verificationCodeIn } from './testing/verification-code';
import { SupabaseStorageService } from '@modules/documents/supabase-storage.service';
import { EMAIL_SENDER } from '@/integrations/email/email.sender';
import { PendingRegistrationsService } from '@modules/auth/pending-registrations.service';
import { SupervisorAccountsService } from '@modules/auth/supervisor-accounts.service';
import {
  checkUniversityEmail,
  effectiveEmailDomains,
} from '@common/identity/university-email-domains';

const API = '/api/v1';
const PASSWORD = 'Password123';
const DAY = 24 * 60 * 60 * 1000;

/**
 * University e-mail registration and verification (AppModule, verification required):
 * exact-domain allowlist per university, PENDING_VERIFICATION until the code is entered,
 * e-mail correction, resend limits, 24-hour cleanup, statistics and bypass attempts.
 */
describe('University e-mail registration and verification (AppModule integration)', () => {
  let app: INestApplication;
  let db: InMemoryPrisma;
  let jwt: JwtService;
  const mail = new FakeEmailSender();
  let um = ''; // Almaarefa (central allowlist: um.edu.sa, student.um.edu.sa)
  let ksu = ''; // King Saud University (ksu.edu.sa, student.ksu.edu.sa)
  const tokens: Record<string, string> = {};
  const ids: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${tokens[k]}` });
  const lastCode = (to: string) =>
    [...mail.sent]
      .reverse()
      .map((m) => (m.to === to ? verificationCodeIn(m.text) : null))
      .find((c) => !!c) ?? null;
  const user = (k: string) => db.user.rows.find((u: any) => u.id === ids[k]);
  const register = (body: Record<string, unknown>) =>
    http()
      .post(`${API}/auth/register`)
      .send({
        password: PASSWORD,
        role: 'STUDENT',
        universityId: um,
        firstName: 'Test',
        ...body,
      });
  const signUp = async (k: string, body: Record<string, unknown>) => {
    const res = await register(body).expect(201);
    ids[k] = res.body.user.id;
    tokens[k] = res.body.tokens.accessToken;
    return res.body;
  };
  const verify = (email: string, code: string | null) =>
    http().post(`${API}/auth/verify-email/code`).send({ email, code });

  beforeAll(async () => {
    applyTestEnv({ EMAIL_VERIFICATION_REQUIRED: 'true' });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppModule } = require('./app.module');
    db = createInMemoryPrisma();
    // the operator stored only the main domain: the central allowlist adds the rest
    um = (await db.university.create({
      data: { name: 'Almaarefa University', code: 'UM', emailDomains: ['um.edu.sa'] },
    }))!.id;
    ksu = (await db.university.create({
      data: { name: 'King Saud University', code: 'KSU' },
    }))!.id;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SupabaseStorageService)
      .useValue(new FakeStorageService())
      .overrideProvider(EMAIL_SENDER)
      .useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    jwt = app.get(JwtService);
    const admin = await db.user.create({
      data: {
        email: 'admin@tammha.site',
        password: 'unused',
        role: 'ADMIN',
        emailVerifiedAt: new Date(),
      },
    });
    tokens.admin = jwt.sign({ sub: admin!.id, email: admin!.email, role: 'ADMIN' });
  });

  afterAll(async () => {
    await app?.close();
    applyTestEnv();
  });

  // ==================================================================
  describe('allowlist rules (unit)', () => {
    it('exact, case-insensitive matching; personal and look-alike domains refused', () => {
      const domains = effectiveEmailDomains({ code: 'um', emailDomains: [' UM.edu.sa '] });
      expect(domains).toEqual(['um.edu.sa', 'student.um.edu.sa']);
      expect(checkUniversityEmail('  Rand@STUDENT.um.edu.sa ', domains)).toMatchObject({
        ok: true,
        email: 'rand@student.um.edu.sa',
      });
      for (const [email, code] of [
        ['rand', 'INVALID_EMAIL'],
        ['rand@', 'INVALID_EMAIL'],
        ['rand@um..edu.sa', 'INVALID_EMAIL'],
        ['rand@gmail.com', 'PERSONAL_EMAIL_NOT_ALLOWED'],
        ['rand@yahoo.co.uk', 'PERSONAL_EMAIL_NOT_ALLOWED'],
        ['rand@hotmail.fr', 'PERSONAL_EMAIL_NOT_ALLOWED'],
        ['rand@um.edu.sa.attacker.com', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH'],
        ['rand@xum.edu.sa', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH'],
        ['rand@a.student.um.edu.sa', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH'],
      ] as const) {
        expect(checkUniversityEmail(email, domains)).toMatchObject({ ok: false, code });
      }
      // an operator typo of a personal provider never becomes an approved domain
      expect(effectiveEmailDomains({ code: 'X', emailDomains: ['gmail.com'] })).toEqual([]);
      expect(checkUniversityEmail('a@uni.example', [])).toMatchObject({
        ok: false,
        code: 'UNIVERSITY_EMAIL_DOMAINS_NOT_CONFIGURED',
      });
    });

    it('GET /universities exposes the approved domains and whether registration is open', async () => {
      const res = await http().get(`${API}/universities`).expect(200);
      expect(res.body.find((u: any) => u.id === um)).toMatchObject({
        emailDomains: ['um.edu.sa', 'student.um.edu.sa'],
        registrationOpen: true,
      });
      expect(res.body.find((u: any) => u.id === ksu)).toMatchObject({
        emailDomains: ['ksu.edu.sa', 'student.ksu.edu.sa'],
        registrationOpen: true,
      });
    });
  });

  // ==================================================================
  describe('registration', () => {
    it('success: PENDING_VERIFICATION, the code goes to the university address only', async () => {
      const before = mail.sent.length;
      const body = await signUp('rand', {
        email: ' Rand.A@Student.UM.edu.sa ',
        studentNumber: 'UM-1',
      });
      expect(body.user).toMatchObject({
        email: 'rand.a@student.um.edu.sa',
        status: 'PENDING_VERIFICATION',
        emailVerified: false,
      });
      expect(body.emailVerificationRequired).toBe(true);
      expect(mail.sent.length).toBe(before + 1);
      expect(mail.sent[mail.sent.length - 1].to).toBe('rand.a@student.um.edu.sa');
      expect(lastCode('rand.a@student.um.edu.sa')).toMatch(/^\d{6}$/);
    });

    it('wrong university: an address of another university is refused for the selected one', async () => {
      const res = await register({
        email: 'nora@ksu.edu.sa',
        studentNumber: 'UM-2',
      }).expect(400);
      expect(res.body).toMatchObject({
        code: 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH',
        details: {
          allowedDomains: ['um.edu.sa', 'student.um.edu.sa'],
          messageAr: expect.stringContaining('الجامعة المختارة'),
        },
      });
      // the same address is fine with its own university
      await signUp('nora', { email: 'nora@ksu.edu.sa', studentNumber: 'K-2', universityId: ksu });
    });

    it('invalid and personal domains are refused before anything is created or sent', async () => {
      const users = db.user.rows.length;
      const sent = mail.sent.length;
      for (const [email, code] of [
        ['someone@gmail.com', 'PERSONAL_EMAIL_NOT_ALLOWED'],
        ['someone@outlook.sa', 'PERSONAL_EMAIL_NOT_ALLOWED'],
        ['someone@um.edu.sa.evil.com', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH'],
        ['someone@umedu.sa', 'UNIVERSITY_EMAIL_DOMAIN_MISMATCH'],
      ]) {
        const res = await register({ email, studentNumber: 'X-100' }).expect(400);
        expect(res.body.code).toBe(code);
      }
      expect(db.user.rows.length).toBe(users);
      expect(mail.sent.length).toBe(sent);
    });

    it('duplicate e-mails are refused in any letter case', async () => {
      const res = await register({
        email: 'RAND.A@student.um.edu.sa',
        studentNumber: 'UM-3',
      }).expect(409);
      expect(res.body.code).toBe('EMAIL_ALREADY_REGISTERED');
    });

    it('an unverified account cannot use the system and is not found by other students', async () => {
      for (const path of ['/dashboard/student', '/notifications', '/projects']) {
        const res = await http().get(`${API}${path}`).set(as('rand')).expect(403);
        expect(res.body.code).toBe('EMAIL_NOT_VERIFIED');
      }
      await verify('nora@ksu.edu.sa', lastCode('nora@ksu.edu.sa')).expect(200);
      await signUp('lama', { email: 'lama@ksu.edu.sa', studentNumber: 'K-3', universityId: ksu });
      await http()
        .get(`${API}/students/search?studentNumber=K-3`)
        .set(as('nora'))
        .expect(404);
    });

    it('unverified accounts are excluded from the user statistics', async () => {
      const res = await http()
        .get(`${API}/admin/users/stats`)
        .set(as('admin'))
        .expect(200);
      // verified: the admin and nora; pending: rand and lama
      expect(res.body).toEqual({
        registeredUsers: 2,
        activeUsers: 2,
        students: 1,
        supervisors: 0,
        pendingVerification: 2,
      });
      await http().get(`${API}/admin/users/stats`).set(as('nora')).expect(403);
    });
  });

  // ==================================================================
  describe('verification page: correct the e-mail, resend', () => {
    it('change the e-mail without registering again: revalidated, old codes stop working', async () => {
      const oldCode = lastCode('rand.a@student.um.edu.sa')!;
      const personal = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('rand'))
        .send({ newEmail: 'rand@gmail.com' })
        .expect(400);
      expect(personal.body.code).toBe('PERSONAL_EMAIL_NOT_ALLOWED');
      const otherUni = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('rand'))
        .send({ newEmail: 'rand@ksu.edu.sa' })
        .expect(400);
      expect(otherUni.body.code).toBe('UNIVERSITY_EMAIL_DOMAIN_MISMATCH');
      const taken = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('rand'))
        .send({ newEmail: 'admin@tammha.site' })
        .expect(400); // not an Almaarefa address
      expect(taken.body.code).toBe('UNIVERSITY_EMAIL_DOMAIN_MISMATCH');

      const res = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('rand'))
        .send({ newEmail: 'Rand.A@um.edu.sa' })
        .expect(200);
      expect(res.body.email).toBe('rand.a@um.edu.sa');
      expect(user('rand')).toMatchObject({
        email: 'rand.a@um.edu.sa',
        pendingUniversityEmail: 'rand.a@um.edu.sa',
        status: 'PENDING_VERIFICATION',
      });
      await verify('rand.a@student.um.edu.sa', oldCode).expect(400);
      await verify('rand.a@um.edu.sa', oldCode === lastCode('rand.a@um.edu.sa') ? null : oldCode).expect(400);
    });

    it('resend is rate limited (60-second cooldown, 5 codes per hour)', async () => {
      const r1 = await http()
        .post(`${API}/auth/verify-email/resend`)
        .send({ email: 'rand.a@um.edu.sa' })
        .expect(200);
      expect(r1.body.retryAfterSeconds).toBeGreaterThan(0);
      const authed = await http()
        .post(`${API}/auth/resend-verification`)
        .set(as('rand'))
        .expect(429);
      expect(authed.body.code).toBe('VERIFICATION_RECENTLY_SENT');
    });

    it('e-mail changes count towards the hourly cap', async () => {
      // spread the earlier codes out so only the hourly cap applies
      for (const t of db.authToken.rows as any[]) {
        if (t.userId === ids.lama) t.createdAt = new Date(Date.now() - 2 * 60_000);
      }
      for (let i = 1; i <= 4; i++) {
        await http()
          .post(`${API}/auth/verify-email/change-email/me`)
          .set(as('lama'))
          .send({ newEmail: `lama${i}@ksu.edu.sa` })
          .expect(200);
      }
      const capped = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('lama'))
        .send({ newEmail: 'lama9@ksu.edu.sa' })
        .expect(429);
      expect(capped.body.code).toBe('VERIFICATION_RECENTLY_SENT');
    });

    it('an expired code fails; a fresh code activates the account', async () => {
      const code = lastCode('rand.a@um.edu.sa')!;
      const rows = (db.authToken.rows as any[]).filter(
        (t) => t.userId === ids.rand && t.type === AuthTokenType.EMAIL_VERIFICATION && !t.usedAt,
      );
      for (const t of rows) t.expiresAt = new Date(Date.now() - 1000);
      const expired = await verify('rand.a@um.edu.sa', code).expect(400);
      expect(expired.body.code).toBe('VERIFICATION_CODE_INVALID');
      for (const t of db.authToken.rows as any[]) {
        if (t.userId === ids.rand) t.createdAt = new Date(Date.now() - 2 * 60 * 60_000);
      }
      await http()
        .post(`${API}/auth/verify-email/resend`)
        .send({ email: 'rand.a@um.edu.sa' })
        .expect(200);
      await verify('rand.a@um.edu.sa', lastCode('rand.a@um.edu.sa')).expect(200);
      expect(user('rand')).toMatchObject({
        status: 'ACTIVE',
        universityEmail: 'rand.a@um.edu.sa',
      });
      await http().get(`${API}/dashboard/student`).set(as('rand')).expect(200);
      const change = await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('rand'))
        .send({ newEmail: 'rand.b@um.edu.sa' })
        .expect(409);
      expect(change.body.code).toBe('EMAIL_ALREADY_VERIFIED');
    });
  });

  // ==================================================================
  describe('bypass attempts through the API', () => {
    it('status or verification fields cannot be sent at registration or in the profile', async () => {
      for (const extra of [
        { status: 'ACTIVE' },
        { emailVerifiedAt: new Date().toISOString() },
        { isActive: true },
      ]) {
        await register({ email: 'hack@um.edu.sa', studentNumber: 'H-1', ...extra }).expect(400);
      }
      await signUp('hack', { email: 'hack@um.edu.sa', studentNumber: 'H-1' });
      await http()
        .patch(`${API}/users/me`)
        .set(as('hack'))
        .send({ status: 'ACTIVE' })
        .expect(403); // the profile itself is closed until verification
      await http()
        .post(`${API}/auth/verify-email`)
        .send({ token: 'a'.repeat(43) })
        .expect(400);
      const wrong = lastCode('hack@um.edu.sa') === '000000' ? '111111' : '000000';
      await verify('hack@um.edu.sa', wrong).expect(400);
      expect(user('hack')).toMatchObject({ status: 'PENDING_VERIFICATION', emailVerifiedAt: null });
    });

    it('an older pending account on a personal address can never activate it', async () => {
      const legacy = await db.user.create({
        data: {
          email: 'old.student@gmail.com',
          password: 'unused',
          role: 'STUDENT',
          universityId: um,
          studentNumber: 'OLD-1',
          status: 'PENDING_VERIFICATION',
        },
      });
      ids.old = legacy!.id;
      tokens.old = jwt.sign({ sub: legacy!.id, email: legacy!.email, role: 'STUDENT' });
      const sent = mail.sent.length;
      await http()
        .post(`${API}/auth/verify-email/resend`)
        .send({ email: 'old.student@gmail.com' })
        .expect(200); // same generic answer ...
      expect(mail.sent.length).toBe(sent); // ... but no code goes to a personal mailbox
      const authed = await http()
        .post(`${API}/auth/resend-verification`)
        .set(as('old'))
        .expect(400);
      expect(authed.body.code).toBe('PERSONAL_EMAIL_NOT_ALLOWED');
      // the fix: move to the university address, then verify there
      await http()
        .post(`${API}/auth/verify-email/change-email/me`)
        .set(as('old'))
        .send({ newEmail: 'old.student@um.edu.sa' })
        .expect(200);
      await verify('old.student@um.edu.sa', lastCode('old.student@um.edu.sa')).expect(200);
      expect(user('old')).toMatchObject({ status: 'ACTIVE' });
    });
  });

  // ==================================================================
  describe('unverified registrations are removed after 24 hours', () => {
    it('removes only incomplete self-registrations; verified and admin-created accounts stay', async () => {
      await app.get(SupervisorAccountsService).create({
        email: 'dr.huda@um.edu.sa',
        firstName: 'Huda',
        universityId: um,
      });
      const cleanup = app.get(PendingRegistrationsService);
      // not yet 24 hours since the last code: nothing is removed
      expect(await cleanup.removeExpired(new Date())).toBe(0);
      const removed = await cleanup.removeExpired(new Date(Date.now() + DAY + 60_000));
      const emails = db.user.rows.map((u: any) => u.email);
      expect(removed).toBe(2); // hack and lama (pending, no team, no project)
      expect(emails).not.toContain('hack@um.edu.sa');
      expect(emails.some((e: string) => e.startsWith('lama'))).toBe(false);
      for (const kept of [
        'rand.a@um.edu.sa',
        'nora@ksu.edu.sa',
        'old.student@um.edu.sa',
        'dr.huda@um.edu.sa', // waiting for the 7-day activation link
        'admin@tammha.site',
      ]) {
        expect(emails).toContain(kept);
      }
      expect(
        (db.authToken.rows as any[]).some((t) => t.userId === ids.hack),
      ).toBe(false);
    });

    it('an expired registration no longer blocks the e-mail or the student number', async () => {
      await signUp('again', { email: 'again@um.edu.sa', studentNumber: 'AG-1' });
      for (const t of db.authToken.rows as any[]) {
        if (t.userId === ids.again) t.createdAt = new Date(Date.now() - DAY - 60_000);
      }
      const res = await register({ email: 'again@um.edu.sa', studentNumber: 'AG-1' }).expect(201);
      expect(res.body.user.id).not.toBe(ids.again);
      expect(db.user.rows.filter((u: any) => u.email === 'again@um.edu.sa')).toHaveLength(1);
    });
  });
});
