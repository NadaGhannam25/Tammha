import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { configureApp } from '../app.setup';
import { createInMemoryPrisma, InMemoryPrisma } from '../testing/in-memory-prisma';
import { applyTestEnv } from '../testing/test-env';
import { FakeStorageService } from '../testing/fake-storage';
import { FakeAiTextProvider } from '../testing/fake-ai-provider';
import { FakeEmailSender } from '../testing/fake-email-sender';
import { verificationCodeIn } from '../testing/verification-code';
import { SupabaseStorageService } from '@modules/documents/supabase-storage.service';
import { AI_TEXT_PROVIDER } from '@/integrations/ai/ai.provider';
import { EMAIL_SENDER } from '@/integrations/email/email.sender';
import { ProjectHandbookService } from '@modules/ai-support/handbook/project-handbook.service';

/**
 * SYSTEM FLOW CHECK — one command walks the whole student + supervisor flow
 * with valid, invalid and illogical inputs and writes a report:
 *
 *   npm run qa:flow
 *   -> qa-report/system-flow-report.html  (+ .md)
 *
 * Runs the real AppModule (all guards, validation, business rules) with production
 * settings (e-mail verification required). Only the database (in memory), file storage,
 * e-mail and Gemini are replaced, so nothing touches the live site or real accounts.
 *
 * Every probe says what SHOULD happen:
 *   valid     -> should be accepted   (rejected = BUG)
 *   invalid   -> should be refused    (accepted = BUG)
 *   illogical -> should be refused    (accepted = REVIEW: works, but makes no sense)
 *   any 5xx   -> BUG (server error)
 */
const API = '/api/v1';
const PASSWORD = 'Password123';
const DAY = 24 * 60 * 60 * 1000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();
const dateOnly = (n: number) => inDays(n).slice(0, 10);
const HANDBOOK_PDF = readFileSync(join(__dirname, '..', 'testing', 'fixtures', 'handbook-sample.pdf'));
const DOC_PDF = Buffer.from('%PDF-1.4 tammha qa document');

type Kind = 'valid' | 'invalid' | 'illogical';
type Verdict = 'OK' | 'BUG' | 'REVIEW';
interface Row {
  area: string;
  title: string;
  kind: Kind;
  status: number;
  code: string;
  verdict: Verdict;
}
const rows: Row[] = [];

const AREAS: Record<string, string> = {
  register: '1. التسجيل وتأكيد البريد',
  login: '2. تسجيل الدخول والصلاحيات',
  project: '3. إنشاء المشروع والفريق',
  supervisor: '4. طلب المشرف',
  details: '5. بيانات المشروع وإكمال الإعداد',
  milestones: '6. المراحل',
  tasks: '7. المهام',
  documents: '8. الملفات والتغذية الراجعة',
  meetings: '9. الاجتماعات',
  isolation: '10. عزل البيانات بين الفرق والجامعات',
};

// Windows machines boot the whole AppModule slower than the 5-second Jest default
jest.setTimeout(180_000);

describe('Tammha system flow check', () => {
  let app: INestApplication;
  let db: InMemoryPrisma;
  let handbooks: ProjectHandbookService;
  const mail = new FakeEmailSender();
  const ai = new FakeAiTextProvider();
  let um = '';
  let ksu = '';
  const t: Record<string, string> = {};
  const id: Record<string, string> = {};
  const http = () => request(app.getHttpServer());
  const as = (k: string) => ({ Authorization: `Bearer ${t[k]}` });

  /** sends one request and records whether the system behaved as it should */
  async function probe(
    area: keyof typeof AREAS,
    title: string,
    kind: Kind,
    send: () => request.Test,
  ) {
    const res = await send();
    const accepted = res.status >= 200 && res.status < 300;
    let verdict: Verdict;
    if (res.status >= 500) verdict = 'BUG';
    else if (kind === 'valid') verdict = accepted ? 'OK' : 'BUG';
    else if (kind === 'invalid') verdict = accepted ? 'BUG' : 'OK';
    else verdict = accepted ? 'REVIEW' : 'OK';
    const body = res.body ?? {};
    const code = String(
      body.code ?? (Array.isArray(body.message) ? body.message[0] : body.message) ?? '',
    ).slice(0, 90);
    rows.push({ area: AREAS[area], title, kind, status: res.status, code, verdict });
    return res;
  }

  const lastCode = (to: string) =>
    [...mail.sent]
      .reverse()
      .map((m) => (m.to === to ? verificationCodeIn(m.text) : null))
      .find((c) => !!c) ?? null;

  async function student(key: string, email: string, studentNumber: string, universityId = um) {
    const reg = await http()
      .post(`${API}/auth/register`)
      .send({ email, password: PASSWORD, firstName: key, lastName: 'QA', role: 'STUDENT', universityId, studentNumber });
    if (reg.status !== 201) throw new Error(`setup: register ${email} -> ${reg.status} ${JSON.stringify(reg.body)}`);
    await http().post(`${API}/auth/verify-email/code`).send({ email, code: lastCode(email) });
    const login = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD });
    t[key] = login.body.tokens.accessToken;
    id[key] = login.body.user.id;
    await http().post(`${API}/users/me/onboarding/complete`).set(as(key));
  }

  async function supervisor(key: string, email: string, universityId = um) {
    const res = await http()
      .post(`${API}/admin/supervisors`)
      .set(as('admin'))
      .send({ email, firstName: key, lastName: 'QA', universityId });
    if (res.status !== 201) throw new Error(`setup: supervisor ${email} -> ${res.status} ${JSON.stringify(res.body)}`);
    const msg = [...mail.sent].reverse().find((m) => m.to === email)!;
    const token = /\/activate-account\.html\?token=([A-Za-z0-9_-]{43})/.exec(msg.text)![1];
    await http().post(`${API}/auth/activate-account`).send({ token, newPassword: PASSWORD });
    const login = await http().post(`${API}/auth/login`).send({ email, password: PASSWORD });
    t[key] = login.body.tokens.accessToken;
    id[key] = login.body.user.id;
  }

  beforeAll(async () => {
    applyTestEnv({ EMAIL_VERIFICATION_REQUIRED: 'true' });
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { AppModule } = require('../app.module');
    db = createInMemoryPrisma();
    um = (await db.university.create({ data: { name: 'Almaarefa University', code: 'UM', emailDomains: ['um.edu.sa'] } }))!.id;
    ksu = (await db.university.create({ data: { name: 'King Saud University', code: 'KSU' } }))!.id;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService).useValue(db)
      .overrideProvider(SupabaseStorageService).useValue(new FakeStorageService())
      .overrideProvider(AI_TEXT_PROVIDER).useValue(ai)
      .overrideProvider(EMAIL_SENDER).useValue(mail)
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    handbooks = app.get(ProjectHandbookService);
    await db.user.create({
      data: { email: 'admin@tammha.site', password: await bcrypt.hash(PASSWORD, 4), role: 'ADMIN', emailVerifiedAt: new Date() },
    });
    const login = await http().post(`${API}/auth/login`).send({ email: 'admin@tammha.site', password: PASSWORD });
    t.admin = login.body.tokens.accessToken;
  });

  afterAll(async () => {
    await app?.close();
    applyTestEnv();
    writeReport();
  });

  // ================================================================
  it('1. registration and e-mail verification', async () => {
    const reg = (body: Record<string, unknown>) => () =>
      http().post(`${API}/auth/register`).send({
        password: PASSWORD, firstName: 'Rand', lastName: 'QA', role: 'STUDENT', universityId: um, studentNumber: 'S900', ...body,
      });
    await probe('register', 'تسجيل طالبة ببريد جامعي صحيح @um.edu.sa', 'valid', reg({ email: 'rand@um.edu.sa', studentNumber: 'S100' }));
    await probe('register', 'تسجيل ببريد الطلاب @student.um.edu.sa', 'valid', reg({ email: 'noor@student.um.edu.sa', studentNumber: 'S101' }));
    await probe('register', 'تسجيل ببريد Gmail', 'invalid', reg({ email: 'rand.qa@gmail.com' }));
    await probe('register', 'تسجيل ببريد Outlook', 'invalid', reg({ email: 'rand.qa@outlook.com' }));
    await probe('register', 'نطاق مزيّف يشبه الجامعة um.edu.sa.evil.com', 'invalid', reg({ email: 'x@um.edu.sa.evil.com' }));
    await probe('register', 'نطاق مزيّف fakeum.edu.sa', 'invalid', reg({ email: 'x@fakeum.edu.sa' }));
    await probe('register', 'بريد جامعة ثانية (ksu.edu.sa) مع اختيار جامعة المعرفة', 'invalid', reg({ email: 'x@ksu.edu.sa' }));
    await probe('register', 'نفس البريد مرة ثانية بأحرف كبيرة RAND@UM.EDU.SA', 'invalid', reg({ email: 'RAND@UM.EDU.SA', studentNumber: 'S102' }));
    await probe('register', 'نفس الرقم الجامعي لطالبة ثانية', 'invalid', reg({ email: 'dup.number@um.edu.sa', studentNumber: 'S100' }));
    await probe('register', 'بدون رقم جامعي', 'invalid', reg({ email: 'nonumber@um.edu.sa', studentNumber: undefined }));
    await probe('register', 'كلمة مرور ضعيفة "123"', 'invalid', reg({ email: 'weak@um.edu.sa', password: '123' }));
    await probe('register', 'بريد بصيغة غلط "rand@"', 'invalid', reg({ email: 'rand@' }));
    await probe('register', 'تسجيل مشرف ببريد جامعي صحيح', 'valid', reg({ email: 'selfsup@um.edu.sa', role: 'SUPERVISOR', studentNumber: undefined }));
    await probe('register', 'تسجيل مشرف ببريد Gmail', 'invalid', reg({ email: 'dr.qa@gmail.com', role: 'SUPERVISOR', studentNumber: undefined }));
    await probe('register', 'تسجيل ذاتي كأدمن', 'invalid', reg({ email: 'selfadmin@um.edu.sa', role: 'ADMIN' }));
    await probe('register', 'جامعة غير موجودة', 'invalid', reg({ email: 'x2@um.edu.sa', universityId: 'no-such-university' }));
    await probe('register', 'اسم أول فاضي (مسافات بس)', 'illogical', reg({ email: 'blank.name@um.edu.sa', firstName: '   ', studentNumber: 'S103' }));
    await probe('register', 'اسم أول طويل جدًا (300 حرف)', 'illogical', reg({ email: 'long.name@um.edu.sa', firstName: 'ر'.repeat(300), studentNumber: 'S104' }));
    await probe('register', 'رقم جامعي رموز غريبة "!!@@##"', 'illogical', reg({ email: 'weird.number@um.edu.sa', studentNumber: '!!@@##' }));

    // verification
    const login = await http().post(`${API}/auth/login`).send({ email: 'rand@um.edu.sa', password: PASSWORD });
    t.pending = login.body.tokens?.accessToken ?? '';
    await probe('register', 'حساب غير مؤكد يحاول يفتح مشاريعه', 'invalid', () => http().get(`${API}/projects/me`).set(as('pending')));
    await probe('register', 'حساب غير مؤكد يحاول ينشئ مشروع', 'invalid', () => http().post(`${API}/projects`).set(as('pending')).send({ name: 'Hack' }));
    await probe('register', 'تأكيد البريد برمز غلط', 'invalid', () => http().post(`${API}/auth/verify-email/code`).send({ email: 'rand@um.edu.sa', code: '000000' }));
    await probe('register', 'تأكيد البريد برمز من 3 أرقام', 'invalid', () => http().post(`${API}/auth/verify-email/code`).send({ email: 'rand@um.edu.sa', code: '123' }));
    await probe('register', 'تغيير البريد قبل التأكيد إلى Gmail', 'invalid', () => http().post(`${API}/auth/verify-email/change-email/me`).set(as('pending')).send({ newEmail: 'rand.qa@gmail.com' }));
    await probe('register', 'تأكيد البريد بالرمز الصحيح', 'valid', () => http().post(`${API}/auth/verify-email/code`).send({ email: 'rand@um.edu.sa', code: lastCode('rand@um.edu.sa') }));
    await probe('register', 'إدخال نفس الرمز بعد التأكيد (يرد: البريد مؤكد مسبقًا)', 'valid', () => http().post(`${API}/auth/verify-email/code`).send({ email: 'rand@um.edu.sa', code: lastCode('rand@um.edu.sa') }));
  });

  // ================================================================
  it('2. login and roles', async () => {
    const login = (body: Record<string, unknown>) => () => http().post(`${API}/auth/login`).send(body);
    await probe('login', 'دخول ببريد وكلمة مرور صحيحة', 'valid', login({ email: 'rand@um.edu.sa', password: PASSWORD }));
    await probe('login', 'دخول ببريد بأحرف كبيرة ومسافات', 'valid', login({ email: '  RAND@um.edu.sa ', password: PASSWORD }));
    await probe('login', 'كلمة مرور غلط', 'invalid', login({ email: 'rand@um.edu.sa', password: 'Wrong123' }));
    await probe('login', 'بريد غير مسجل', 'invalid', login({ email: 'ghost@um.edu.sa', password: PASSWORD }));
    await probe('login', 'طالبة تختار "مشرف" في صفحة الدخول', 'invalid', login({ email: 'rand@um.edu.sa', password: PASSWORD, role: 'SUPERVISOR' }));
    await probe('login', 'فتح صفحة محمية بدون تسجيل دخول', 'invalid', () => http().get(`${API}/projects/me`));
    await probe('login', 'فتح صفحة محمية بتوكن مزوّر', 'invalid', () => http().get(`${API}/projects/me`).set({ Authorization: 'Bearer abc.def.ghi' }));

    // the cast for the rest of the run
    await student('leader', 'leader@um.edu.sa', 'S200');
    await student('member', 'member@um.edu.sa', 'S201');
    await student('member2', 'member2@student.um.edu.sa', 'S202');
    await student('outsider', 'outsider@um.edu.sa', 'S203');
    await student('ksuStudent', 'k1@ksu.edu.sa', 'K200', ksu);
    await supervisor('sup', 'dr.sup@um.edu.sa');
    await supervisor('sup2', 'dr.other@um.edu.sa');
    await supervisor('ksuSup', 'dr.k@ksu.edu.sa', ksu);

    await probe('login', 'المشرف يدخل ويختار "طالب" في صفحة الدخول', 'invalid', login({ email: 'dr.sup@um.edu.sa', password: PASSWORD, role: 'STUDENT' }));
    await probe('login', 'طالبة تفتح لوحة المشرف', 'invalid', () => http().get(`${API}/dashboard/supervisor`).set(as('leader')));
    await probe('login', 'المشرف يفتح لوحة الطالب', 'illogical', () => http().get(`${API}/dashboard/student`).set(as('sup')));
    await probe('login', 'طالبة تفتح إحصائيات الأدمن', 'invalid', () => http().get(`${API}/admin/users/stats`).set(as('leader')));
    await probe('login', 'طالبة تنشئ حساب مشرف', 'invalid', () => http().post(`${API}/admin/supervisors`).set(as('leader')).send({ email: 'x@um.edu.sa', universityId: um }));
    await probe('login', 'طالبة تغيّر دورها لأدمن من ملفها الشخصي', 'invalid', () => http().patch(`${API}/users/me`).set(as('leader')).send({ role: 'ADMIN' }));
    await probe('login', 'طالبة تغيّر بريدها من ملفها الشخصي', 'invalid', () => http().patch(`${API}/users/me`).set(as('leader')).send({ email: 'new@gmail.com' }));
    await probe('login', 'الأدمن ينشئ مشرف ببريد Gmail', 'invalid', () => http().post(`${API}/admin/supervisors`).set(as('admin')).send({ email: 'dr.x@gmail.com', firstName: 'X', lastName: 'Y', universityId: um }));
  });

  // ================================================================
  const p = { projectId: '', teamId: '', code: '' };
  it('3. project and team', async () => {
    await probe('project', 'إنشاء مشروع باسم فاضي', 'invalid', () => http().post(`${API}/projects`).set(as('leader')).send({ name: '' }));
    await probe('project', 'إنشاء مشروع باسم مسافات بس', 'illogical', () => http().post(`${API}/projects`).set(as('outsider')).send({ name: '    ' }));
    const created = await probe('project', 'إنشاء مشروع صحيح', 'valid', () => http().post(`${API}/projects`).set(as('leader')).send({ name: 'Smart Campus Navigator' }));
    p.projectId = created.body.project?.id;
    p.teamId = created.body.team?.id;
    p.code = created.body.invitation?.code;
    await probe('project', 'نفس الطالبة تنشئ مشروع ثاني وهي في مشروع', 'illogical', () => http().post(`${API}/projects`).set(as('leader')).send({ name: 'Second project' }));
    await probe('project', 'المشرف ينشئ مشروع', 'invalid', () => http().post(`${API}/projects`).set(as('sup')).send({ name: 'Supervisor project' }));

    const invite = (k: string, studentNumber: string) => () =>
      http().post(`${API}/teams/${p.teamId}/student-invitations`).set(as(k)).send({ studentNumber });
    const inv = await probe('project', 'القائدة تدعو زميلة بالرقم الجامعي', 'valid', invite('leader', 'S201'));
    await probe('project', 'دعوة نفس الزميلة مرة ثانية', 'invalid', invite('leader', 'S201'));
    await probe('project', 'القائدة تدعو نفسها', 'invalid', invite('leader', 'S200'));
    await probe('project', 'دعوة رقم جامعي غير موجود', 'invalid', invite('leader', 'S999'));
    await probe('project', 'دعوة طالبة من جامعة ثانية (K200)', 'invalid', invite('leader', 'K200'));
    await probe('project', 'المشرف يدعو طالبة للفريق', 'invalid', invite('sup', 'S202'));
    await probe('project', 'طالبة من خارج الفريق تقبل دعوة غيرها', 'invalid', () => http().post(`${API}/team-invitations/${inv.body.id}/accept`).set(as('outsider')));
    await probe('project', 'الزميلة تقبل الدعوة', 'valid', () => http().post(`${API}/team-invitations/${inv.body.id}/accept`).set(as('member')));
    await probe('project', 'قبول نفس الدعوة مرة ثانية', 'invalid', () => http().post(`${API}/team-invitations/${inv.body.id}/accept`).set(as('member')));
    await probe('project', 'انضمام بكود دعوة غلط', 'invalid', () => http().post(`${API}/teams/join`).set(as('member2')).send({ code: 'WRONG-CODE' }));
    await probe('project', 'انضمام بكود الدعوة الصحيح', 'valid', () => http().post(`${API}/teams/join`).set(as('member2')).send({ code: p.code }));
    await probe('project', 'طالبة من جامعة ثانية تنضم بكود الدعوة', 'invalid', () => http().post(`${API}/teams/join`).set(as('ksuStudent')).send({ code: p.code }));
    await probe('project', 'المشرف ينضم للفريق بكود الدعوة', 'invalid', () => http().post(`${API}/teams/join`).set(as('sup')).send({ code: p.code }));
    await probe('project', 'عضوة تحذف القائدة من الفريق', 'invalid', () => http().delete(`${API}/teams/${p.teamId}/members/${id.leader}`).set(as('member')));
    await probe('project', 'عضوة تنقل القيادة لنفسها', 'invalid', () => http().patch(`${API}/teams/${p.teamId}/leader`).set(as('member')).send({ userId: id.member }));
    await probe('project', 'طالبة من خارج الفريق تعدّل اسم الفريق', 'invalid', () => http().patch(`${API}/teams/${p.teamId}`).set(as('outsider')).send({ name: 'Hacked' }));
  });

  // ================================================================
  it('4. supervisor request', async () => {
    const ask = (k: string, supervisorEmail: string) => () =>
      http().post(`${API}/projects/${p.projectId}/supervision-requests`).set(as(k)).send({ supervisorEmail });
    await probe('supervisor', 'طلب إشراف من بريد طالبة (مو مشرف)', 'invalid', ask('leader', 'outsider@um.edu.sa'));
    await probe('supervisor', 'طلب إشراف من مشرف جامعة ثانية', 'invalid', ask('leader', 'dr.k@ksu.edu.sa'));
    await probe('supervisor', 'طلب إشراف من بريد غير موجود', 'invalid', ask('leader', 'nobody@um.edu.sa'));
    await probe('supervisor', 'طالبة من خارج الفريق ترسل طلب إشراف للمشروع', 'invalid', ask('outsider', 'dr.sup@um.edu.sa'));
    const first = await probe('supervisor', 'القائدة ترسل طلب إشراف لمشرف من نفس الجامعة', 'valid', ask('leader', 'dr.sup@um.edu.sa'));
    await probe('supervisor', 'إرسال طلب ثاني لنفس المشرف وهو معلّق', 'invalid', ask('leader', 'dr.sup@um.edu.sa'));
    await probe('supervisor', 'إرسال طلب لمشرف ثاني والأول للحين معلّق', 'illogical', ask('member', 'dr.other@um.edu.sa'));
    await probe('supervisor', 'مشرف ثاني يقبل طلب مو موجّه له', 'invalid', () => http().post(`${API}/supervision-requests/${first.body.id}/accept`).set(as('sup2')).send({}));
    await probe('supervisor', 'طالبة تقبل طلب الإشراف بنفسها', 'invalid', () => http().post(`${API}/supervision-requests/${first.body.id}/accept`).set(as('leader')).send({}));
    await probe('supervisor', 'المشرف يقبل الطلب', 'valid', () => http().post(`${API}/supervision-requests/${first.body.id}/accept`).set(as('sup')).send({}));
    await probe('supervisor', 'المشرف يرفض نفس الطلب بعد ما قبله', 'invalid', () => http().post(`${API}/supervision-requests/${first.body.id}/reject`).set(as('sup')).send({}));
    await probe('supervisor', 'طلب مشرف ثاني بعد ما انقبل مشرف', 'invalid', ask('leader', 'dr.other@um.edu.sa'));
    const pending = db.supervisionRequest.rows.find((r) => r.projectId === p.projectId && r.status === 'PENDING');
    if (pending) {
      await probe('supervisor', 'المشرف الثاني يقبل طلبه المعلّق بعد ما صار للمشروع مشرف', 'invalid', () => http().post(`${API}/supervision-requests/${pending.id}/accept`).set(as('sup2')).send({}));
    }
  });

  // ================================================================
  it('5. project details and setup completion', async () => {
    const patch = (k: string, body: Record<string, unknown>) => () => http().patch(`${API}/projects/${p.projectId}`).set(as(k)).send(body);
    await probe('details', 'إكمال الإعداد قبل تعبئة المتطلبات', 'invalid', () => http().post(`${API}/projects/${p.projectId}/setup/complete`).set(as('leader')));
    await probe('details', 'المشرف يعدّل بيانات المشروع', 'invalid', patch('sup', { overview: 'Supervisor edit' }));
    await probe('details', 'تصنيف غير موجود', 'invalid', patch('leader', { category: 'SPACE' }));
    await probe('details', 'تاريخ نهاية قبل تاريخ البداية', 'illogical', patch('leader', { startDate: dateOnly(30), endDate: dateOnly(5) }));
    await probe('details', 'تاريخ تسليم متوقع قبل تاريخ البداية', 'illogical', patch('leader', { startDate: dateOnly(30), expectedCompletionDate: dateOnly(10) }));
    await probe('details', 'تاريخ بداية سنة 1990', 'illogical', patch('leader', { startDate: '1990-01-01' }));
    await probe('details', 'تاريخ تسليم متوقع بعد 50 سنة', 'illogical', patch('leader', { expectedCompletionDate: '2076-01-01' }));
    await probe('details', 'الواجهة تحاول تعلّم الإعداد مكتمل بنفسها', 'invalid', patch('leader', { setupStep: 'COMPLETED' }));
    await probe('details', 'تعبئة الوصف والأهداف والتواريخ بشكل صحيح', 'valid', patch('leader', {
      description: 'Campus indoor navigation graduation project',
      overview: 'Indoor navigation for the campus with accessible routes.',
      objectives: ['Map all buildings', 'Accessible routing'],
      category: 'TECHNOLOGY', origin: 'NEW',
      startDate: dateOnly(-10), endDate: dateOnly(150), expectedCompletionDate: dateOnly(150),
    }));
    await probe('details', 'رفع دليل ليس PDF', 'invalid', () => http().put(`${API}/projects/${p.projectId}/handbook`).set(as('leader')).attach('file', Buffer.from('hello'), { filename: 'x.pdf', contentType: 'application/pdf' }));
    await probe('details', 'المشرف يرفع دليل المشروع', 'invalid', () => http().put(`${API}/projects/${p.projectId}/handbook`).set(as('sup')).attach('file', HANDBOOK_PDF, { filename: 'h.pdf', contentType: 'application/pdf' }));
    await probe('details', 'القائدة ترفع دليل PDF صحيح', 'valid', () => http().put(`${API}/projects/${p.projectId}/handbook`).set(as('leader')).attach('file', HANDBOOK_PDF, { filename: 'h.pdf', contentType: 'application/pdf' }));
    await handbooks.whenIdle();
    await probe('details', 'طالبة من خارج الفريق تكمل الإعداد', 'invalid', () => http().post(`${API}/projects/${p.projectId}/setup/complete`).set(as('outsider')));
    await probe('details', 'عضوة في الفريق تكمل الإعداد بعد تعبئة كل المتطلبات (صلاحيات متساوية)', 'valid', () => http().post(`${API}/projects/${p.projectId}/setup/complete`).set(as('member')));
    await probe('details', 'الرجوع لخطوة الفريق بعد إكمال الإعداد', 'invalid', () => http().patch(`${API}/projects/${p.projectId}/setup`).set(as('leader')).send({ step: 'TEAM' }));
  });

  // ================================================================
  const m = { id: '' };
  it('6. milestones', async () => {
    const add = (k: string, body: Record<string, unknown>) => () => http().post(`${API}/milestones`).set(as(k)).send({ projectId: p.projectId, ...body });
    const ok = await probe('milestones', 'إضافة مرحلة صحيحة', 'valid', add('leader', { title: 'Chapter 4 - Implementation', dueDate: inDays(40), order: 1 }));
    m.id = ok.body.id;
    await probe('milestones', 'مرحلة بعنوان حرف واحد', 'invalid', add('leader', { title: 'A', dueDate: inDays(20) }));
    await probe('milestones', 'مرحلة بدون تاريخ', 'invalid', add('leader', { title: 'No date' }));
    await probe('milestones', 'مرحلة بترتيب 0', 'invalid', add('leader', { title: 'Order zero', dueDate: inDays(20), order: 0 }));
    await probe('milestones', 'مرحلة تاريخها في الماضي (مسموح: تسجيل مرحلة خلصت)', 'valid', add('leader', { title: 'Past stage', dueDate: inDays(-30) }));
    await probe('milestones', 'مرحلة تاريخها بعد نهاية المشروع', 'illogical', add('leader', { title: 'After the end', dueDate: inDays(400) }));
    await probe('milestones', 'مرحلة ثانية برقم ترتيب مختلف', 'valid', add('leader', { title: 'Chapter 5 - Testing', dueDate: inDays(60), order: 2 }));
    await probe('milestones', 'مرحلتين بنفس رقم الترتيب', 'illogical', add('leader', { title: 'Duplicate order', dueDate: inDays(50), order: 1 }));
    await probe('milestones', 'المشرف يضيف مرحلة', 'invalid', add('sup', { title: 'Supervisor stage', dueDate: inDays(20) }));
    await probe('milestones', 'طالبة من خارج الفريق تضيف مرحلة', 'invalid', add('outsider', { title: 'Outsider stage', dueDate: inDays(20) }));
  });

  // ================================================================
  it('7. tasks', async () => {
    const add = (k: string, body: Record<string, unknown>) => () => http().post(`${API}/tasks`).set(as(k)).send({ projectId: p.projectId, ...body });
    const task = await probe('tasks', 'القائدة تضيف مهمة وتسندها لعضوة', 'valid', add('leader', { title: 'Build the map data model', assignedStudentId: id.member, milestoneId: m.id, dueDate: inDays(20) }));
    const taskId = task.body.id;
    await probe('tasks', 'عضوة تضيف مهمة للفريق', 'valid', add('member', { title: 'Write unit tests' }));
    await probe('tasks', 'مهمة بعنوان حرف واحد', 'invalid', add('leader', { title: 'x' }));
    await probe('tasks', 'مهمة بعنوان مسافات بس', 'illogical', add('leader', { title: '     ' }));
    await probe('tasks', 'إسناد مهمة للمشرف', 'invalid', add('leader', { title: 'For the supervisor', assignedStudentId: id.sup }));
    await probe('tasks', 'إسناد مهمة لطالبة من خارج الفريق', 'invalid', add('leader', { title: 'For an outsider', assignedStudentId: id.outsider }));
    await probe('tasks', 'حالة مهمة غير موجودة "DONE"', 'invalid', add('leader', { title: 'Bad status', status: 'DONE' }));
    await probe('tasks', 'مهمة موعدها في الماضي (مسموح: تسجيل مهمة خلصت)', 'valid', add('leader', { title: 'Already late', dueDate: inDays(-5) }));
    await probe('tasks', 'مهمة موعدها نفس يوم موعد مرحلتها', 'valid', add('leader', { title: 'Same day as its stage', milestoneId: m.id, dueDate: inDays(40) }));
    await probe('tasks', 'مهمة موعدها بعد موعد مرحلتها', 'illogical', add('leader', { title: 'After its stage', milestoneId: m.id, dueDate: inDays(90) }));
    await probe('tasks', 'المشرف يضيف مهمة', 'invalid', add('sup', { title: 'Supervisor task' }));
    await probe('tasks', 'طالبة من خارج الفريق تضيف مهمة', 'invalid', add('outsider', { title: 'Outsider task' }));
    const status = (k: string, s: string) => () => http().patch(`${API}/tasks/${taskId}`).set(as(k)).send({ status: s });
    await probe('tasks', 'عضوة ثانية (مو المسندة لها) تغيّر حالة المهمة', 'invalid', status('member2', 'COMPLETED'));
    await probe('tasks', 'القائدة (مو المسندة لها) تغيّر حالة المهمة', 'invalid', status('leader', 'COMPLETED'));
    await probe('tasks', 'المشرف يغيّر حالة المهمة', 'invalid', status('sup', 'COMPLETED'));
    await probe('tasks', 'المسندة لها تغيّر الحالة إلى قيد التنفيذ', 'valid', status('member', 'IN_PROGRESS'));
    await probe('tasks', 'المسندة لها تغيّر الحالة إلى مكتملة', 'valid', status('member', 'COMPLETED'));
    await probe('tasks', 'طالبة من خارج الفريق تحذف المهمة', 'invalid', () => http().delete(`${API}/tasks/${taskId}`).set(as('outsider')));
    await probe('tasks', 'المشرف يعلّق على مهمة (التعليق للطلاب، والمشرف يستخدم التغذية الراجعة)', 'invalid', () => http().post(`${API}/tasks/${taskId}/comments`).set(as('sup')).send({ content: 'Looks good' }));
    await probe('tasks', 'تعليق فاضي على المهمة', 'invalid', () => http().post(`${API}/tasks/${taskId}/comments`).set(as('member')).send({ content: '' }));
  });

  // ================================================================
  it('8. documents and feedback', async () => {
    const upload = (k: string, file: Buffer, filename: string, type: string) => () =>
      http().post(`${API}/documents/upload`).set(as(k)).field('projectId', p.projectId).field('title', 'Chapter 4').field('submitForReview', 'true').attach('file', file, { filename, contentType: type });
    const doc = await probe('documents', 'عضوة ترفع ملف PDF وترسله للمراجعة', 'valid', upload('member', DOC_PDF, 'c4.pdf', 'application/pdf'));
    const docId = doc.body.id;
    await probe('documents', 'رفع ملف تنفيذي .exe', 'invalid', upload('member', Buffer.from('MZ fake exe'), 'virus.exe', 'application/octet-stream'));
    await probe('documents', 'رفع ملف فاضي (0 بايت)', 'invalid', upload('member', Buffer.alloc(0), 'empty.pdf', 'application/pdf'));
    await probe('documents', 'ملف نصي باسم .pdf (مسموح: كل الملفات ما عدا البرامج التنفيذية)', 'valid', upload('member', Buffer.from('just text, not a pdf'), 'fake.pdf', 'application/pdf'));
    await probe('documents', 'طالبة من خارج الفريق ترفع ملف للمشروع', 'invalid', upload('outsider', DOC_PDF, 'x.pdf', 'application/pdf'));
    await probe('documents', 'طالبة من خارج الفريق تحذف الملف', 'invalid', () => http().delete(`${API}/documents/${docId}`).set(as('outsider')));
    const fb = (k: string, body: Record<string, unknown>) => () => http().post(`${API}/feedback`).set(as(k)).send(body);
    await probe('documents', 'المشرف يطلب تعديلات على الملف', 'valid', fb('sup', { documentId: docId, comment: 'Clarify the scope', status: 'CHANGES_REQUESTED' }));
    await probe('documents', 'طالبة تكتب تغذية راجعة لنفسها', 'invalid', fb('member', { documentId: docId, comment: 'Self review' }));
    await probe('documents', 'مشرف مو مشرف المشروع يكتب تغذية راجعة', 'invalid', fb('sup2', { documentId: docId, comment: 'Not my project' }));
    await probe('documents', 'تغذية راجعة فاضية (بدون تعليق ولا قرار)', 'illogical', fb('sup', { documentId: docId }));
    await probe('documents', 'طالبة تعتمد ملفها بنفسها (APPROVED)', 'invalid', () => http().patch(`${API}/documents/${docId}/submission-status`).set(as('member')).send({ status: 'APPROVED' }));
    await probe('documents', 'المشرف يعتمد الملف', 'valid', () => http().patch(`${API}/documents/${docId}/submission-status`).set(as('sup')).send({ status: 'APPROVED' }));
  });

  // ================================================================
  it('9. meetings', async () => {
    const add = (k: string, body: Record<string, unknown>) => () =>
      http().post(`${API}/meetings`).set(as(k)).send({ projectId: p.projectId, title: 'Weekly check-in', durationMinutes: 30, ...body });
    const meeting = await probe('meetings', 'المشرف يجدول اجتماع بعد يومين', 'valid', add('sup', { scheduledAt: inDays(2) }));
    await probe('meetings', 'اجتماع في الماضي', 'illogical', add('sup', { scheduledAt: inDays(-3) }));
    await probe('meetings', 'اجتماع مدته دقيقتين', 'invalid', add('sup', { scheduledAt: inDays(3), durationMinutes: 2 }));
    await probe('meetings', 'اجتماع مدته 10 ساعات', 'invalid', add('sup', { scheduledAt: inDays(3), durationMinutes: 600 }));
    await probe('meetings', 'تاريخ اجتماع بصيغة غلط', 'invalid', add('sup', { scheduledAt: 'tomorrow' }));
    await probe('meetings', 'مشرف مو مشرف المشروع يجدول اجتماع', 'invalid', add('sup2', { scheduledAt: inDays(2) }));
    await probe('meetings', 'طالبة من خارج الفريق تجدول اجتماع', 'invalid', add('outsider', { scheduledAt: inDays(2) }));
    const after = new Date(new Date(meeting.body.scheduledAt ?? inDays(2)).getTime() + 30 * 60_000).toISOString();
    await probe('meetings', 'اجتماع يبدأ مباشرة بعد نهاية الاجتماع الأول', 'valid', add('sup', { scheduledAt: after }));
    await probe('meetings', 'اجتماع يتداخل مع نص الاجتماع الأول', 'illogical', add('sup', { scheduledAt: new Date(new Date(meeting.body.scheduledAt ?? inDays(2)).getTime() + 15 * 60_000).toISOString() }));
    await probe('meetings', 'اجتماعين بنفس الوقت للمشروع', 'illogical', add('sup', { scheduledAt: meeting.body.scheduledAt ?? inDays(2) }));
    await probe('meetings', 'طالبة من خارج الفريق تلغي الاجتماع', 'invalid', () => http().post(`${API}/meetings/${meeting.body.id}/cancel`).set(as('outsider')));
  });

  // ================================================================
  it('10. data isolation', async () => {
    await probe('isolation', 'طالبة من خارج الفريق تفتح المشروع', 'invalid', () => http().get(`${API}/projects/${p.projectId}`).set(as('outsider')));
    await probe('isolation', 'طالبة من جامعة ثانية تفتح المشروع', 'invalid', () => http().get(`${API}/projects/${p.projectId}`).set(as('ksuStudent')));
    await probe('isolation', 'مشرف جامعة ثانية يفتح المشروع', 'invalid', () => http().get(`${API}/projects/${p.projectId}`).set(as('ksuSup')));
    await probe('isolation', 'مشرف من نفس الجامعة مو مشرف المشروع يفتحه', 'invalid', () => http().get(`${API}/projects/${p.projectId}`).set(as('sup2')));
    await probe('isolation', 'طالبة من خارج الفريق تشوف مهام المشروع', 'invalid', () => http().get(`${API}/tasks?projectId=${p.projectId}`).set(as('outsider')));
    await probe('isolation', 'طالبة من خارج الفريق تشوف ملفات المشروع', 'invalid', () => http().get(`${API}/documents?projectId=${p.projectId}`).set(as('outsider')));
    await probe('isolation', 'طالبة تبحث عن طالبة من جامعة ثانية', 'invalid', () => http().get(`${API}/students/search?studentNumber=K200`).set(as('leader')));
    await probe('isolation', 'عضوة تفتح المشروع', 'valid', () => http().get(`${API}/projects/${p.projectId}`).set(as('member2')));
    await probe('isolation', 'المشرف يفتح لوحة المشرف ويشوف المشروع', 'valid', () => http().get(`${API}/dashboard/supervisor`).set(as('sup')));
    await probe('isolation', 'القائدة تفتح لوحة الطالب', 'valid', () => http().get(`${API}/dashboard/student`).set(as('leader')));
  });

  // ================================================================
  function writeReport() {
    const count = (v: Verdict) => rows.filter((r) => r.verdict === v).length;
    const kindAr: Record<Kind, string> = { valid: 'صحيح', invalid: 'غلط', illogical: 'غير منطقي' };
    const verdictAr: Record<Verdict, string> = { OK: 'سليم', BUG: 'خلل', REVIEW: 'يحتاج مراجعة' };
    const outcome = (r: Row) => (r.status >= 200 && r.status < 300 ? 'انقبل' : r.status >= 500 ? 'خطأ سيرفر' : 'انرفض');
    const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);

    const md = [
      `# Tammha system flow check (${stamp} UTC)`,
      `Total ${rows.length} | OK ${count('OK')} | BUG ${count('BUG')} | REVIEW ${count('REVIEW')}`,
      '',
      '| Verdict | Area | Case | Kind | HTTP | Code |',
      '|---|---|---|---|---|---|',
      ...rows.map((r) => `| ${r.verdict} | ${r.area} | ${r.title} | ${r.kind} | ${r.status} | ${r.code} |`),
    ].join('\n');

    const section = (v: Verdict, heading: string, note: string) => {
      const list = rows.filter((r) => r.verdict === v);
      if (!list.length) return '';
      return `<h2 class="${v}">${heading} (${list.length})</h2><p class="note">${note}</p><ul>${list
        .map((r) => `<li><b>${esc(r.title)}</b> <span>${esc(r.area)} · ${kindAr[r.kind]} · ${outcome(r)} (${r.status}${r.code ? ' ' + esc(r.code) : ''})</span></li>`)
        .join('')}</ul>`;
    };
    const table = Object.values(AREAS)
      .map((area) => {
        const list = rows.filter((r) => r.area === area);
        if (!list.length) return '';
        return `<h3>${area}</h3><table><tr><th>الحالة</th><th>النوع</th><th>النتيجة</th><th>التقييم</th></tr>${list
          .map((r) => `<tr class="${r.verdict}"><td>${esc(r.title)}</td><td>${kindAr[r.kind]}</td><td>${outcome(r)} <small>${r.status} ${esc(r.code)}</small></td><td>${verdictAr[r.verdict]}</td></tr>`)
          .join('')}</table>`;
      })
      .join('');
    const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>Tammha system flow check</title>
<style>body{font-family:Segoe UI,Tahoma,sans-serif;background:#fff;color:#1d2330;max-width:1000px;margin:24px auto;padding:0 16px;line-height:1.6}
h1{color:#2557d6;margin-bottom:4px}.sum{display:flex;gap:12px;margin:16px 0}.sum div{flex:1;border:1px solid #e3e7ef;border-radius:12px;padding:12px;text-align:center}
.sum b{display:block;font-size:28px}.note{color:#5b6475;margin-top:-8px}h2.BUG{color:#c62828}h2.REVIEW{color:#b26a00}h2.OK{color:#2e7d32}
li span{color:#5b6475;font-size:13px;margin-inline-start:6px}table{width:100%;border-collapse:collapse;margin-bottom:20px;font-size:14px}
th,td{border-bottom:1px solid #edf0f5;padding:6px 8px;text-align:start}tr.BUG td{background:#fdecea}tr.REVIEW td{background:#fff6e0}small{color:#8a93a5}</style></head><body>
<h1>تقرير اختبار مسار نظام تممها</h1><div class="note">${stamp} UTC · نفس كود السيرفر، بقاعدة بيانات وهمية</div>
<div class="sum"><div><b>${rows.length}</b>حالة</div><div style="color:#2e7d32"><b>${count('OK')}</b>سليم</div><div style="color:#c62828"><b>${count('BUG')}</b>خلل</div><div style="color:#b26a00"><b>${count('REVIEW')}</b>يحتاج مراجعة</div></div>
${section('BUG', 'خلل', 'شي صحيح انرفض، أو شي غلط انقبل، أو خطأ في السيرفر.')}
${section('REVIEW', 'يحتاج مراجعة', 'النظام قبله، بس منطقيًا المفروض يرفضه أو ينبّه عليه.')}
<h2>كل الحالات</h2>${table}</body></html>`;

    const dir = resolve(process.cwd(), 'qa-report');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'system-flow-report.md'), md);
    writeFileSync(join(dir, 'system-flow-report.html'), html);
    // console summary
    const line = (r: Row) => `  [${r.verdict}] ${r.area} | ${r.title} -> ${r.status} ${r.code}`;
    console.log(
      [
        '',
        `TAMMHA SYSTEM FLOW CHECK: ${rows.length} cases | OK ${count('OK')} | BUG ${count('BUG')} | REVIEW ${count('REVIEW')}`,
        ...rows.filter((r) => r.verdict !== 'OK').map(line),
        `Report: ${join(dir, 'system-flow-report.html')}`,
        '',
      ].join('\n'),
    );
  }
});
