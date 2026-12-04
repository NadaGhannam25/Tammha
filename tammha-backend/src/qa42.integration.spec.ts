import { Test } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import request from 'supertest';
import { PrismaService } from '@/prisma/prisma.service';
import { configureApp, createSwaggerDocument } from '@/app.setup';
import { testConfigModule } from '@/testing/test-env';
import {
  createInMemoryPrisma,
  InMemoryPrisma,
} from '@/testing/in-memory-prisma';
import { FakeStorageService } from '@/testing/fake-storage';
import { AuthModule } from '@modules/auth/auth.module';
import { UsersModule } from '@modules/users/users.module';
import { ProjectsModule } from '@modules/projects/projects.module';
import { TeamsModule } from '@modules/teams/teams.module';
import { TasksModule } from '@modules/tasks/tasks.module';
import { DocumentsModule } from '@modules/documents/documents.module';
import { SupabaseStorageService } from '@modules/documents/supabase-storage.service';

/**
 * QA 42: a file (upload or link) belongs to a stage of its project (milestoneId).
 * Real controllers, services, guards and validation; Prisma in memory, storage faked.
 */
describe('QA 42: the project stage of a file (integration)', () => {
  let app: INestApplication;
  let db: InMemoryPrisma;
  let jwt: JwtService;
  const API = '/api/v1';
  const users: Record<string, { id: string; token: string }> = {};
  const as = (key: string) => ({ Authorization: `Bearer ${users[key].token}` });
  const http = () => request(app.getHttpServer());
  const PDF = Buffer.from('%PDF-1.4 fake test document');
  let projectA = '';
  let projectB = '';
  let taskForBob = '';
  let docA = '';
  let docB = '';

  async function seedUser(key: string, role: string) {
    const u = await db.user.create({
      data: {
        email: `${key}@test.local`,
        password: 'unused',
        firstName: key,
        role,
        studentNumber: role === 'STUDENT' ? `SN-${key.toUpperCase()}` : null,
        universityId: 'uni-1',
      },
    });
    users[key] = {
      id: u!.id,
      token: jwt.sign({ sub: u!.id, email: u!.email, role }),
    };
  }
  const upload = async (who: string, projectId: string, title: string) =>
    (
      await http()
        .post(`${API}/documents/upload`)
        .set(as(who))
        .field('projectId', projectId)
        .field('title', title)
        .attach('file', PDF, {
          filename: `${title}.pdf`,
          contentType: 'application/pdf',
        })
        .expect(201)
    ).body.id as string;

  beforeAll(async () => {
    db = createInMemoryPrisma();
    const moduleRef = await Test.createTestingModule({
      imports: [
        testConfigModule(),
        AuthModule,
        UsersModule,
        TeamsModule,
        ProjectsModule,
        TasksModule,
        DocumentsModule,
      ],
    })
      .overrideProvider(PrismaService)
      .useValue(db)
      .overrideProvider(SupabaseStorageService)
      .useValue(new FakeStorageService())
      .compile();
    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    jwt = app.get(JwtService);

    for (const s of ['alice', 'bob', 'carl', 'erin'])
      await seedUser(s, 'STUDENT');
    await seedUser('sam', 'SUPERVISOR');
    // Project A: alice (leader), bob and carl (members). Project B: erin.
    const a = await http()
      .post(`${API}/projects`)
      .set(as('alice'))
      .send({ name: 'Project A' })
      .expect(201);
    projectA = a.body.project.id;
    for (const who of ['bob', 'carl']) {
      await http()
        .post(`${API}/teams/join`)
        .set(as(who))
        .send({ code: a.body.invitation.code })
        .expect(200);
    }
    const b = await http()
      .post(`${API}/projects`)
      .set(as('erin'))
      .send({ name: 'Project B' })
      .expect(201);
    projectB = b.body.project.id;
    taskForBob = (
      await http()
        .post(`${API}/tasks`)
        .set(as('alice'))
        .send({
          projectId: projectA,
          title: 'Write chapter 3',
          assignedStudentId: users.bob.id,
        })
        .expect(201)
    ).body.id;
    docA = await upload('carl', projectA, 'Plan');
    docB = await upload('erin', projectB, 'Other');
  });

  afterAll(async () => {
    await app?.close();
  });

  let stageA = '';
  let stageB = '';
  beforeAll(async () => {
    const due = new Date(Date.now() + 30 * 86400000);
    stageA = (
      await db.milestone.create({
        data: { projectId: projectA, title: 'Design', dueDate: due },
      })
    )!.id;
    stageB = (
      await db.milestone.create({
        data: { projectId: projectB, title: 'Other', dueDate: due },
      })
    )!.id;
  });

  const send = (who: string, fields: Record<string, string>) => {
    let r = http().post(`${API}/documents/upload`).set(as(who));
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r.attach('file', PDF, {
      filename: 'chapter.pdf',
      contentType: 'application/pdf',
    });
  };

  it('an upload keeps its stage; the file views show it', async () => {
    const r = await send('bob', {
      projectId: projectA,
      title: 'Chapter',
      milestoneId: stageA,
    }).expect(201);
    expect(r.body.milestone).toEqual({ id: stageA, title: 'Design' });
    const list = await http()
      .get(`${API}/documents?projectId=${projectA}`)
      .set(as('alice'))
      .expect(200);
    const row = (list.body.items || list.body).find(
      (d: any) => d.id === r.body.id,
    );
    expect(row.milestone).toEqual({ id: stageA, title: 'Design' });
    // without a stage: null
    const none = await send('bob', {
      projectId: projectA,
      title: 'No stage',
    }).expect(201);
    expect(none.body.milestone).toBeNull();
  });

  it('refuses a stage of another project or a missing one', async () => {
    const other = await send('bob', {
      projectId: projectA,
      title: 'X',
      milestoneId: stageB,
    }).expect(400);
    expect(other.body.code).toBe('MILESTONE_PROJECT_MISMATCH');
    const missing = await send('bob', {
      projectId: projectA,
      title: 'X',
      milestoneId: 'nope',
    }).expect(404);
    expect(missing.body.code).toBe('MILESTONE_NOT_FOUND');
  });

  it('a link keeps its stage; deleting the stage leaves the file without one', async () => {
    const r = await http()
      .post(`${API}/documents/link`)
      .set(as('bob'))
      .send({
        projectId: projectA,
        title: 'Repo',
        url: 'https://github.com/x/y',
        milestoneId: stageA,
      })
      .expect(201);
    expect(r.body.milestone).toEqual({ id: stageA, title: 'Design' });
    await db.milestone.delete({ where: { id: stageA } });
    const one = await http()
      .get(`${API}/documents/${r.body.id}`)
      .set(as('bob'))
      .expect(200);
    expect(one.body.milestone).toBeNull();
  });
});
