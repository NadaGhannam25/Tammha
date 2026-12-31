import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './app.module';
import { PrismaService } from './prisma/prisma.service';
import { configureApp } from './app.setup';
import {
  createInMemoryPrisma,
  InMemoryPrisma,
} from './testing/in-memory-prisma';
import { FakeStorageService } from './testing/fake-storage';
import { FakeEmailSender } from './testing/fake-email-sender';
import { SupabaseStorageService } from '@modules/documents/supabase-storage.service';
import { EMAIL_SENDER } from '@/integrations/email/email.sender';

const API = '/api/v1';
const PASSWORD = 'Password123';
const DAY = 24 * 60 * 60 * 1000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();
const dateOnly = (n: number) => inDays(n).slice(0, 10);

/**
 * Logical checks found by the system flow check (npm run qa:flow): names are not blank,
 * project dates are in a sensible range and order, stages stay inside the project and
 * keep distinct positions, and a stage's tasks are not due after the stage.
 */
describe('Date, order and name rules (AppModule integration)', () => {
  let app: INestApplication;
  let db: InMemoryPrisma;
  let uni = '';
  let token = '';
  let projectId = '';
  const http = () => request(app.getHttpServer());
  const auth = () => ({ Authorization: `Bearer ${token}` });
  const register = (body: Record<string, unknown>) =>
    http()
      .post(`${API}/auth/register`)
      .send({
        password: PASSWORD,
        role: 'STUDENT',
        universityId: uni,
        studentNumber: 'R100',
        firstName: 'Rand',
        ...body,
      });
  const patchProject = (body: Record<string, unknown>) =>
    http().patch(`${API}/projects/${projectId}`).set(auth()).send(body);
  const addStage = (body: Record<string, unknown>) =>
    http()
      .post(`${API}/milestones`)
      .set(auth())
      .send({ projectId, ...body });
  const addTask = (body: Record<string, unknown>) =>
    http()
      .post(`${API}/tasks`)
      .set(auth())
      .send({ projectId, ...body });

  beforeAll(async () => {
    db = createInMemoryPrisma();
    uni = (await db.university.create({
      data: { name: 'Almaarefa University', code: 'UM', emailDomains: ['um.edu.sa'] },
    }))!.id;
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SupabaseStorageService)
      .useValue(new FakeStorageService())
      .overrideProvider(EMAIL_SENDER)
      .useValue(new FakeEmailSender())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    const res = await register({ email: 'rand@um.edu.sa' }).expect(201);
    token = res.body.tokens.accessToken;
    projectId = (
      await http()
        .post(`${API}/projects`)
        .set(auth())
        .send({ name: 'Rules project' })
        .expect(201)
    ).body.project.id;
  });

  afterAll(async () => {
    await app?.close();
  });

  it('a first or last name made of spaces is refused', async () => {
    const blank = await register({
      email: 'blank@um.edu.sa',
      studentNumber: 'R101',
      firstName: '   ',
    }).expect(400);
    expect(JSON.stringify(blank.body)).toContain('firstName must not be empty');
    await register({
      email: 'blank2@um.edu.sa',
      studentNumber: 'R102',
      lastName: ' ',
    }).expect(400);
    await http()
      .patch(`${API}/users/me`)
      .set(auth())
      .send({ firstName: '  ' })
      .expect(400);
  });

  it('project dates: in a sensible range, and the end / expected completion not before the start', async () => {
    for (const body of [
      { startDate: '1990-01-01' },
      { expectedCompletionDate: '2076-01-01' },
      { endDate: '2099-12-31' },
    ]) {
      const res = await patchProject(body).expect(400);
      expect(res.body.code).toBe('DATE_OUT_OF_RANGE');
    }
    const early = await patchProject({
      startDate: dateOnly(30),
      expectedCompletionDate: dateOnly(10),
    }).expect(400);
    expect(early.body.code).toBe('INVALID_DATE_RANGE');
    await patchProject({ startDate: dateOnly(30), endDate: dateOnly(5) }).expect(400);
    // once saved, a later change of the start alone is checked against the stored dates
    await patchProject({
      startDate: dateOnly(-10),
      endDate: dateOnly(120),
      expectedCompletionDate: dateOnly(120),
    }).expect(200);
    const after = await patchProject({ startDate: dateOnly(200) }).expect(400);
    expect(after.body.code).toBe('INVALID_DATE_RANGE');
    // creating a project checks the same rules
    const created = await http()
      .post(`${API}/projects`)
      .set(auth())
      .send({ name: 'Old dates', startDate: '2001-01-01' })
      .expect(400);
    expect(created.body.code).toBe('DATE_OUT_OF_RANGE');
  });

  let stageId = '';
  it('stages: not due after the project end; positions are unique', async () => {
    const late = await addStage({ title: 'Too late', dueDate: inDays(200) }).expect(400);
    expect(late.body.code).toBe('MILESTONE_AFTER_PROJECT_END');
    // due on the project's last day is fine
    await addStage({ title: 'Last day', dueDate: inDays(120) }).expect(201);
    stageId = (
      await addStage({ title: 'Chapter 4', dueDate: inDays(40), order: 1 }).expect(201)
    ).body.id;
    const dup = await addStage({ title: 'Also first', dueDate: inDays(50), order: 1 }).expect(409);
    expect(dup.body.code).toBe('MILESTONE_ORDER_TAKEN');
    const second = await addStage({ title: 'Chapter 5', dueDate: inDays(60), order: 2 }).expect(201);
    // moving a stage onto a taken position, or past the project end, is refused
    const moved = await http()
      .patch(`${API}/milestones/${second.body.id}`)
      .set(auth())
      .send({ order: 1 })
      .expect(409);
    expect(moved.body.code).toBe('MILESTONE_ORDER_TAKEN');
    await http()
      .patch(`${API}/milestones/${second.body.id}`)
      .set(auth())
      .send({ dueDate: inDays(300) })
      .expect(400);
    // keeping its own position is not a conflict
    await http()
      .patch(`${API}/milestones/${stageId}`)
      .set(auth())
      .send({ order: 1, title: 'Chapter 4 - Implementation' })
      .expect(200);
  });

  it("tasks of a stage are not due after the stage (same day allowed); tasks without a stage are free", async () => {
    const late = await addTask({
      title: 'After its stage',
      milestoneId: stageId,
      dueDate: inDays(55),
    }).expect(400);
    expect(late.body.code).toBe('TASK_AFTER_MILESTONE_DUE');
    const sameDay = await addTask({
      title: 'Same day',
      milestoneId: stageId,
      dueDate: inDays(40),
    }).expect(201);
    await addTask({ title: 'No stage', dueDate: inDays(90) }).expect(201);
    // moving the date past the stage, or attaching a late task to the stage, is refused
    await http()
      .patch(`${API}/tasks/${sameDay.body.id}`)
      .set(auth())
      .send({ dueDate: inDays(70) })
      .expect(400);
    const free = await addTask({ title: 'Free task', dueDate: inDays(80) }).expect(201);
    const attach = await http()
      .patch(`${API}/tasks/${free.body.id}`)
      .set(auth())
      .send({ milestoneId: stageId })
      .expect(400);
    expect(attach.body.code).toBe('TASK_AFTER_MILESTONE_DUE');
    // tasks dated in the past stay allowed (recording work already done)
    await addTask({ title: 'Done last week', dueDate: inDays(-7) }).expect(201);
  });
});
