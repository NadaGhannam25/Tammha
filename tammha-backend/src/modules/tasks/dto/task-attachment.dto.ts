import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Trim } from '@common/utils/trim.transform';

export class AddTaskAttachmentDto {
  @ApiProperty({
    description:
      "A file of the task's project (GET /documents?projectId=…). The file stays in the project files; the " +
      'task only links to it, so no storage is used twice.',
    example: 'clvt7doc0001',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  documentId!: string;
}

export class TaskAttachmentViewDto {
  @ApiProperty() id!: string;
  @ApiProperty() taskId!: string;
  @ApiProperty({
    description: 'Open it with GET /documents/:documentId (signed URL)',
  })
  documentId!: string;
  @ApiProperty({ example: 'Project plan' }) title!: string;
  @ApiProperty({ example: 'plan.pdf' }) fileName!: string;
  @ApiProperty({ example: 182044 }) fileSize!: number;
  @ApiProperty({
    description: 'QA 41: the file the supervisor approved for this task',
  })
  approved!: boolean;
  @ApiProperty({ type: Date }) createdAt!: Date;
}

/** QA 41: the team asks the supervisor to review the task's files. */
export class RequestTaskReviewDto {
  @ApiProperty({
    description: 'Message to the supervisor (e.g. which file to choose)',
    example: 'We uploaded two versions; which one fits better?',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  note!: string;
}

export class ApproveTaskFileDto {
  @ApiProperty({ description: 'An attachment of the task (its id)' })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  attachmentId!: string;
}

export class TaskReviewViewDto {
  @ApiProperty({ enum: ['NONE', 'REQUESTED', 'APPROVED'] })
  status!: 'NONE' | 'REQUESTED' | 'APPROVED';
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty({ nullable: true, type: Date }) requestedAt!: Date | null;
  @ApiProperty({
    nullable: true,
    description: 'Who sent the request (id, firstName, lastName)',
  })
  requestedBy!: {
    id: string;
    firstName: string | null;
    lastName: string | null;
  } | null;
  @ApiProperty({ nullable: true, type: Date }) approvedAt!: Date | null;
  @ApiProperty({ nullable: true, type: String })
  approvedAttachmentId!: string | null;
}
