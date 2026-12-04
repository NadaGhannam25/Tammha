import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '@/prisma/prisma.service';
import { AuthUser } from '@common/types/auth-user.type';
import { WorkspaceAccessService } from '@common/workspace/workspace-access.service';
import {
  WorkspaceErrorCode as E,
  workspaceError,
} from '@common/workspace/workspace-errors';
import { fileNameFromStoragePath } from '@modules/documents/document-files';
import { NotificationType } from '@prisma/client';
import { NotificationsService } from '@modules/notifications/notifications.service';
import { displayName } from '@modules/users/account.service';
import {
  AddTaskAttachmentDto,
  ApproveTaskFileDto,
  RequestTaskReviewDto,
  TaskAttachmentViewDto,
  TaskReviewViewDto,
} from './dto/task-attachment.dto';

/** An attachment row points to a project file: fileUrl = "document:<documentId>". */
const DOCUMENT_REF = 'document:';

/**
 * Task attachments = files of the task's project linked to the task. The file itself stays in
 * the project files (one stored copy, counted once in the storage quota, deleted with the file).
 * Students of the project and its supervisor see them; the Team Leader and the task's assignee
 * link or unlink them.
 */
@Injectable()
export class TaskAttachmentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: WorkspaceAccessService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(user: AuthUser, taskId: string): Promise<TaskAttachmentViewDto[]> {
    const task = await this.getTask(taskId);
    await this.access.assertCanViewProject(user, task.projectId);
    return this.views(taskId, task.projectId);
  }

  async add(
    user: AuthUser,
    taskId: string,
    dto: AddTaskAttachmentDto,
  ): Promise<TaskAttachmentViewDto[]> {
    const task = await this.assertCanEdit(user, taskId);
    const doc = await this.prisma.document.findUnique({
      where: { id: dto.documentId },
      select: {
        id: true,
        projectId: true,
        title: true,
        fileUrl: true,
        fileSize: true,
      },
    });
    if (!doc || doc.projectId !== task.projectId) {
      throw new BadRequestException({
        code: 'ATTACHMENT_DOCUMENT_INVALID',
        message: "Choose a file of this task's project",
      });
    }
    const existing = await this.prisma.attachment.findFirst({
      where: { taskId, fileUrl: `${DOCUMENT_REF}${doc.id}` },
      select: { id: true },
    });
    if (existing) {
      throw new ConflictException({
        code: 'ATTACHMENT_EXISTS',
        message: 'This file is already attached to the task',
      });
    }
    await this.prisma.attachment.create({
      data: {
        taskId,
        fileUrl: `${DOCUMENT_REF}${doc.id}`,
        fileName: fileNameFromStoragePath(doc.fileUrl) || doc.title,
        fileSize: doc.fileSize,
      },
    });
    return this.views(taskId, task.projectId);
  }

  async remove(
    user: AuthUser,
    taskId: string,
    attachmentId: string,
  ): Promise<TaskAttachmentViewDto[]> {
    const task = await this.assertCanEdit(user, taskId);
    const row = await this.prisma.attachment.findUnique({
      where: { id: attachmentId },
      select: { id: true, taskId: true },
    });
    if (!row || row.taskId !== taskId) {
      throw new NotFoundException({
        code: 'ATTACHMENT_NOT_FOUND',
        message: 'Attachment not found',
      });
    }
    await this.prisma.attachment.delete({ where: { id: attachmentId } });
    return this.views(taskId, task.projectId);
  }

  /** Attachments whose project file still exists (a deleted file disappears from the task). */
  private async views(
    taskId: string,
    projectId: string,
  ): Promise<TaskAttachmentViewDto[]> {
    const rows = await this.prisma.attachment.findMany({
      where: { taskId },
      orderBy: { createdAt: 'asc' },
    });
    const ids = rows
      .filter((r) => r.fileUrl.startsWith(DOCUMENT_REF))
      .map((r) => r.fileUrl.slice(DOCUMENT_REF.length));
    const docs = ids.length
      ? await this.prisma.document.findMany({
          where: { id: { in: ids }, projectId },
          select: { id: true, title: true, fileUrl: true, fileSize: true },
        })
      : [];
    const byId = new Map(docs.map((d) => [d.id, d]));
    return rows.flatMap((r) => {
      const doc = byId.get(r.fileUrl.slice(DOCUMENT_REF.length));
      if (!r.fileUrl.startsWith(DOCUMENT_REF) || !doc) return [];
      return [
        {
          id: r.id,
          taskId,
          documentId: doc.id,
          title: doc.title,
          fileName: fileNameFromStoragePath(doc.fileUrl) || r.fileName,
          fileSize: doc.fileSize,
          approved: !!r.approvedAt,
          createdAt: r.createdAt,
        },
      ];
    });
  }

  // ==========================================================
  // QA 41: supervisor review of the task's files
  // ==========================================================

  async review(user: AuthUser, taskId: string): Promise<TaskReviewViewDto> {
    const task = await this.getTask(taskId);
    await this.access.assertCanViewProject(user, task.projectId);
    return this.reviewView(taskId);
  }

  /** Any student of the project sends the task's files to the supervisor with a message. */
  async requestReview(
    user: AuthUser,
    taskId: string,
    dto: RequestTaskReviewDto,
  ): Promise<TaskReviewViewDto> {
    const task = await this.getTask(taskId);
    await this.access.assertStudentOfProject(user, task.projectId);
    const files = await this.views(taskId, task.projectId);
    if (!files.length) {
      throw new BadRequestException({
        code: 'TASK_REVIEW_NO_FILES',
        message: 'Attach at least one file before asking for a review',
      });
    }
    const supervisors = await this.access.getProjectSupervisorIds(
      task.projectId,
    );
    if (!supervisors.length) {
      throw new BadRequestException({
        code: 'TASK_REVIEW_NO_SUPERVISOR',
        message: 'The project has no supervisor yet',
      });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.attachment.updateMany({
        where: { taskId },
        data: { approvedAt: null },
      });
      await tx.task.update({
        where: { id: taskId },
        data: {
          reviewNote: dto.note,
          reviewRequestedAt: now,
          reviewRequestedById: user.id,
          reviewApprovedAt: null,
        },
        select: { id: true },
      });
      await this.notifications.notify(
        supervisors,
        {
          type: NotificationType.TASK_UPDATED,
          title: 'Task review requested',
          message: `${displayName(user.firstName, user.lastName)} asked you to review the files of "${task.title}".`,
          data: {
            kind: 'task_review_requested',
            taskId,
            taskTitle: task.title,
            projectId: task.projectId,
          },
          dedupeKey: `task-review:${taskId}:${now.getTime()}`,
        },
        tx,
      );
    });
    return this.reviewView(taskId);
  }

  /** The project's supervisor approves one of the task's files (the best fit). */
  async approveFile(
    user: AuthUser,
    taskId: string,
    dto: ApproveTaskFileDto,
  ): Promise<TaskReviewViewDto> {
    const task = await this.getTask(taskId);
    await this.access.assertSupervisorOfProject(user, task.projectId);
    const files = await this.views(taskId, task.projectId);
    if (!files.some((f) => f.id === dto.attachmentId)) {
      throw new NotFoundException({
        code: 'ATTACHMENT_NOT_FOUND',
        message: 'Attachment not found',
      });
    }
    const now = new Date();
    await this.prisma.$transaction(async (tx) => {
      await tx.attachment.updateMany({
        where: { taskId },
        data: { approvedAt: null },
      });
      await tx.attachment.update({
        where: { id: dto.attachmentId },
        data: { approvedAt: now },
        select: { id: true },
      });
      await tx.task.update({
        where: { id: taskId },
        data: { reviewApprovedAt: now },
        select: { id: true },
      });
      await this.notifications.notify(
        await this.access.getTeamStudentIds(
          (await this.access.getProjectOrThrow(task.projectId)).teamId,
          tx,
        ),
        {
          type: NotificationType.TASK_UPDATED,
          title: 'File approved',
          message: `${displayName(user.firstName, user.lastName)} approved a file of "${task.title}".`,
          data: {
            kind: 'task_file_approved',
            taskId,
            taskTitle: task.title,
            projectId: task.projectId,
          },
          dedupeKey: `task-approved:${taskId}:${now.getTime()}`,
        },
        tx,
      );
    });
    return this.reviewView(taskId);
  }

  private async reviewView(taskId: string): Promise<TaskReviewViewDto> {
    const t = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: {
        reviewNote: true,
        reviewRequestedAt: true,
        reviewRequestedById: true,
        reviewApprovedAt: true,
      },
    });
    const by = t?.reviewRequestedById
      ? await this.prisma.user.findUnique({
          where: { id: t.reviewRequestedById },
          select: { id: true, firstName: true, lastName: true },
        })
      : null;
    const approved = t?.reviewApprovedAt
      ? await this.prisma.attachment.findFirst({
          where: { taskId, approvedAt: { not: null } },
          select: { id: true },
        })
      : null;
    return {
      status: !t?.reviewRequestedAt
        ? 'NONE'
        : t.reviewApprovedAt
          ? 'APPROVED'
          : 'REQUESTED',
      note: t?.reviewNote ?? null,
      requestedAt: t?.reviewRequestedAt ?? null,
      requestedBy: by,
      approvedAt: t?.reviewApprovedAt ?? null,
      approvedAttachmentId: approved?.id ?? null,
    };
  }

  private async getTask(taskId: string) {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, assignedToId: true, title: true },
    });
    if (!task) {
      throw new NotFoundException(
        workspaceError(E.TASK_NOT_FOUND, 'Task not found'),
      );
    }
    return task;
  }

  /** Team Leader of the project, or the student the task is assigned to. */
  private async assertCanEdit(user: AuthUser, taskId: string) {
    const task = await this.getTask(taskId);
    const project = await this.access.assertStudentOfProject(
      user,
      task.projectId,
    );
    // every student of the team manages the task's attachments
    const member = await this.access.findMembershipInTeam(
      user.id,
      project.teamId,
    );
    if (!member && task.assignedToId !== user.id) {
      throw new ForbiddenException({
        code: 'TASK_ATTACHMENT_FORBIDDEN',
        message:
          "The Team Leader or the task's assignee manages its attachments",
      });
    }
    return task;
  }
}
