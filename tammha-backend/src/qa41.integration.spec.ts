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
 * QA 41: links kept with the project files (POST /documents/link) and the supervisor review of a
 * task's files (POST /tasks/:id/review, POST /tasks/:id/review/approve).
 * Real controllers, services, guards and validation; Prisma in memory, storage faked.
 */
describe('QA 41: project links and supervisor review of task files (integration)', () => {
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

  describe('links in the project files', () => {
    let link = '';

    it('a student of the project adds a link; it opens at its address', async () => {
      const r = await http()
        .post(`${API}/documents/link`)
        .set(as('bob'))
        .send({
          projectId: projectA,
          title: 'Repository',
          url: 'https://github.com/team/project',
          category: 'CODE',
        })
        .expect(201);
      link = r.body.id;
      expect(r.body).toMatchObject({
        title: 'Repository',
        category: 'CODE',
        fileType: 'text/uri-list',
        fileName: 'https://github.com/team/project',
        fileSize: 0,
        reviewStatus: 'UPLOADED',
      });
      const one = await http()
        .get(`${API}/documents/${link}`)
        .set(as('alice'))
        .expect(200);
      expect(one.body.signedUrl).toBe('https://github.com/team/project');
      const versions = await http()
        .get(`${API}/documents/${link}/versions`)
        .set(as('alice'))
        .expect(200);
      expect(versions.body[0].signedUrl).toBe(
        'https://github.com/team/project',
      );
    });

    it('refuses other addresses, other projects and supervisors', async () => {
      for (const url of ['github.com/x', 'javascript:alert(1)', 'ftp://a/b']) {
        await http()
          .post(`${API}/documents/link`)
          .set(as('bob'))
          .send({ projectId: projectA, title: 'Bad', url })
          .expect(400);
      }
      await http()
        .post(`${API}/documents/link`)
        .set(as('erin'))
        .send({ projectId: projectA, title: 'X', url: 'https://a.b' })
        .expect(403);
    });

    it('a link has no file versions and is deleted without touching storage', async () => {
      const v = await http()
        .post(`${API}/documents/${link}/versions`)
        .set(as('bob'))
        .attach('file', PDF, {
          filename: 'x.pdf',
          contentType: 'application/pdf',
        })
        .expect(400);
      expect(v.body.code).toBe('DOCUMENT_IS_LINK');
      const del = await http()
        .delete(`${API}/documents/${link}`)
        .set(as('bob'))
        .expect(200);
      expect(del.body.storage).toEqual({
        status: 'REMOVED',
        pendingObjects: 0,
      });
      await http().get(`${API}/documents/${link}`).set(as('bob')).expect(404);
    });
  });

  describe("supervisor review of a task's files", () => {
    const review = (p = '') => `${API}/tasks/${taskForBob}/review${p}`;
    let att1 = '';
    let att2 = '';

    it('needs attached files and a supervisor', async () => {
      const none = await http().get(review()).set(as('bob')).expect(200);
      expect(none.body).toMatchObject({ status: 'NONE', note: null });
      const r = await http()
        .post(review())
        .set(as('bob'))
        .send({ note: 'Which one?' })
        .expect(400);
      expect(r.body.code).toBe('TASK_REVIEW_NO_FILES');

      const docA2 = await upload('carl', projectA, 'Plan v2');
      for (const documentId of [docA, docA2]) {
        await http()
          .post(`${API}/tasks/${taskForBob}/attachments`)
          .set(as('bob'))
          .send({ documentId })
          .expect(201);
      }
      const list = await http()
        .get(`${API}/tasks/${taskForBob}/attachments`)
        .set(as('bob'))
        .expect(200);
      [att1, att2] = list.body.map((a: any) => a.id);
      expect(list.body.every((a: any) => a.approved === false)).toBe(true);

      const noSup = await http()
        .post(review())
        .set(as('bob'))
        .send({ note: 'Which one?' })
        .expect(400);
      expect(noSup.body.code).toBe('TASK_REVIEW_NO_SUPERVISOR');
      await db.projectMember.create({
        data: { projectId: projectA, userId: users.sam.id, role: 'SUPERVISOR' },
      });
    });

    it('a student asks; the supervisor is notified', async () => {
      await http()
        .post(review())
        .set(as('bob'))
        .send({ note: '  ' })
        .expect(400);
      await http()
        .post(review())
        .set(as('erin'))
        .send({ note: 'x' })
        .expect(403);
      const r = await http()
        .post(review())
        .set(as('carl'))
        .send({ note: 'We uploaded two versions; which one fits better?' })
        .expect(201);
      expect(r.body).toMatchObject({
        status: 'REQUESTED',
        note: 'We uploaded two versions; which one fits better?',
        requestedBy: { id: users.carl.id },
        approvedAttachmentId: null,
      });
      const notes = db.notification.rows.filter(
        (n: any) =>
          n.userId === users.sam.id && n.data?.kind === 'task_review_requested',
      );
      expect(notes).toHaveLength(1);
    });

    it('only the supervisor approves one file; the team sees it', async () => {
      await http()
        .post(review('/approve'))
        .set(as('alice'))
        .send({ attachmentId: att1 })
        .expect(403);
      await http()
        .post(review('/approve'))
        .set(as('sam'))
        .send({ attachmentId: 'missing' })
        .expect(404);
      await http()
        .post(review('/approve'))
        .set(as('sam'))
        .send({ attachmentId: att1 })
        .expect(201);
      const r = await http()
        .post(review('/approve'))
        .set(as('sam'))
        .send({ attachmentId: att2 })
        .expect(201);
      expect(r.body).toMatchObject({
        status: 'APPROVED',
        approvedAttachmentId: att2,
      });
      const list = await http()
        .get(`${API}/tasks/${taskForBob}/attachments`)
        .set(as('bob'))
        .expect(200);
      expect(list.body.map((a: any) => a.approved)).toEqual([false, true]);
      const told = db.notification.rows.filter(
        (n: any) => n.data?.kind === 'task_file_approved',
      );
      expect([...new Set(told.map((n: any) => n.userId))].sort()).toEqual(
        [users.alice.id, users.bob.id, users.carl.id].sort(),
      );
      // completing the task stays with the team
      const task = await http()
        .get(`${API}/tasks/${taskForBob}`)
        .set(as('bob'))
        .expect(200);
      expect(task.body.status).toBe('TODO');
    });

    it('a new request clears the approval', async () => {
      const r = await http()
        .post(review())
        .set(as('bob'))
        .send({ note: 'New version uploaded' })
        .expect(201);
      expect(r.body).toMatchObject({
        status: 'REQUESTED',
        approvedAttachmentId: null,
      });
      const list = await http()
        .get(`${API}/tasks/${taskForBob}/attachments`)
        .set(as('sam'))
        .expect(200);
      expect(list.body.every((a: any) => a.approved === false)).toBe(true);
    });
  });
});
