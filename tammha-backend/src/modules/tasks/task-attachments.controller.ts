import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { JwtAuthGuard } from '@modules/auth/guards/jwt-auth.guard';
import { Roles, RolesGuard } from '@modules/auth/guards/roles.guard';
import { CurrentUser } from '@common/decorators/current-user.decorator';
import { AuthUser } from '@common/types/auth-user.type';
import { TaskAttachmentsService } from './task-attachments.service';
import {
  AddTaskAttachmentDto,
  ApproveTaskFileDto,
  RequestTaskReviewDto,
  TaskAttachmentViewDto,
  TaskReviewViewDto,
} from './dto/task-attachment.dto';

@Controller('tasks/:taskId/attachments')
@ApiTags('Tasks')
@ApiBearerAuth('jwt')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles([UserRole.STUDENT, UserRole.SUPERVISOR])
@ApiResponse({ status: 401, description: 'Missing or invalid access token' })
@ApiResponse({ status: 403, description: 'PROJECT_ACCESS_DENIED' })
@ApiResponse({ status: 404, description: 'TASK_NOT_FOUND' })
export class TaskAttachmentsController {
  constructor(private readonly attachments: TaskAttachmentsService) {}

  @Get()
  @ApiOperation({
    summary: 'Files attached to a task',
    description:
      "Project files linked to the task (oldest first). Students of the task's project and its supervisor. " +
      'Open a file with GET /documents/:documentId.',
  })
  @ApiOkResponse({ type: [TaskAttachmentViewDto] })
  list(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.attachments.list(user, taskId);
  }

  @Post()
  @Roles([UserRole.STUDENT])
  @ApiOperation({
    summary: 'Attach a project file to a task',
    description:
      "Team Leader or the task's assignee. The file must belong to the task's project. Returns the new list.",
  })
  @ApiOkResponse({ type: [TaskAttachmentViewDto] })
  @ApiResponse({
    status: 400,
    description: 'ATTACHMENT_DOCUMENT_INVALID (not a file of this project)',
  })
  @ApiResponse({ status: 409, description: 'ATTACHMENT_EXISTS' })
  add(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Body() dto: AddTaskAttachmentDto,
  ) {
    return this.attachments.add(user, taskId, dto);
  }

  @Delete(':attachmentId')
  @Roles([UserRole.STUDENT])
  @ApiOperation({
    summary: 'Remove a file from a task',
    description:
      "Team Leader or the task's assignee. The file stays in the project files. Returns the new list.",
  })
  @ApiOkResponse({ type: [TaskAttachmentViewDto] })
  @ApiResponse({ status: 404, description: 'ATTACHMENT_NOT_FOUND' })
  remove(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Param('attachmentId') attachmentId: string,
  ) {
    return this.attachments.remove(user, taskId, attachmentId);
  }
}

/** QA 41: the team asks the supervisor to review the task's files; the supervisor approves one. */
@Controller('tasks/:taskId/review')
@ApiTags('Tasks')
@ApiBearerAuth('jwt')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles([UserRole.STUDENT, UserRole.SUPERVISOR])
@ApiResponse({ status: 401, description: 'Missing or invalid access token' })
@ApiResponse({ status: 403, description: 'PROJECT_ACCESS_DENIED' })
@ApiResponse({ status: 404, description: 'TASK_NOT_FOUND' })
export class TaskReviewController {
  constructor(private readonly attachments: TaskAttachmentsService) {}

  @Get()
  @ApiOperation({
    summary: "The supervisor review of the task's files",
    description:
      'status NONE (never asked), REQUESTED (waiting for the supervisor) or APPROVED (a file was approved).',
  })
  @ApiOkResponse({ type: TaskReviewViewDto })
  get(@CurrentUser() user: AuthUser, @Param('taskId') taskId: string) {
    return this.attachments.review(user, taskId);
  }

  @Post()
  @Roles([UserRole.STUDENT])
  @ApiOperation({
    summary: "Ask the supervisor to review the task's files",
    description:
      'Any student of the project. Needs at least one attached file and a supervisor. ' +
      'A new request clears the previous approval. The supervisor is notified.',
  })
  @ApiOkResponse({ type: TaskReviewViewDto })
  @ApiResponse({
    status: 400,
    description: 'TASK_REVIEW_NO_FILES or TASK_REVIEW_NO_SUPERVISOR',
  })
  request(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Body() dto: RequestTaskReviewDto,
  ) {
    return this.attachments.requestReview(user, taskId, dto);
  }

  @Post('approve')
  @Roles([UserRole.SUPERVISOR])
  @ApiOperation({
    summary: "Approve one of the task's files (the project's supervisor)",
    description:
      'Marks that attachment as the approved file (one per task). The team is notified; completing the task stays with the team.',
  })
  @ApiOkResponse({ type: TaskReviewViewDto })
  @ApiResponse({ status: 404, description: 'ATTACHMENT_NOT_FOUND' })
  approve(
    @CurrentUser() user: AuthUser,
    @Param('taskId') taskId: string,
    @Body() dto: ApproveTaskFileDto,
  ) {
    return this.attachments.approveFile(user, taskId, dto);
  }
}
