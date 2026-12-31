import { Controller, Get, UseGuards } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { AccountStatus, UserRole } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import { JwtAuthGuard } from './guards/jwt-auth.guard';
import { Roles, RolesGuard } from './guards/roles.guard';

export class UserStatsDto {
  @ApiProperty({ description: 'Verified (ACTIVE) accounts that were not deleted' })
  registeredUsers!: number;
  @ApiProperty({ description: 'Registered accounts that can sign in (isActive)' })
  activeUsers!: number;
  @ApiProperty() students!: number;
  @ApiProperty() supervisors!: number;
  @ApiProperty({
    description:
      'Accounts still waiting for e-mail verification (not counted above; removed after 24 h)',
  })
  pendingVerification!: number;
}

/** Only verified accounts count as registered or active users. */
const VERIFIED = {
  status: AccountStatus.ACTIVE,
  emailVerifiedAt: { not: null },
  deletedAt: null,
};

@Controller('admin/users')
@ApiTags('Admin - Users')
@ApiBearerAuth('jwt')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles([UserRole.ADMIN])
@ApiResponse({ status: 401, description: 'Missing or invalid access token' })
@ApiResponse({ status: 403, description: 'ADMIN only' })
export class AdminUsersController {
  constructor(private readonly prisma: PrismaService) {}

  @Get('stats')
  @ApiOperation({
    summary: 'User counts (ADMIN)',
    description:
      'Registered and active user counts include verified accounts only; PENDING_VERIFICATION ' +
      'accounts are reported separately.',
  })
  @ApiOkResponse({ type: UserStatsDto })
  async stats(): Promise<UserStatsDto> {
    const [registeredUsers, activeUsers, students, supervisors, pendingVerification] =
      await Promise.all([
        this.prisma.user.count({ where: VERIFIED }),
        this.prisma.user.count({ where: { ...VERIFIED, isActive: true } }),
        this.prisma.user.count({ where: { ...VERIFIED, role: UserRole.STUDENT } }),
        this.prisma.user.count({ where: { ...VERIFIED, role: UserRole.SUPERVISOR } }),
        this.prisma.user.count({
          where: { status: AccountStatus.PENDING_VERIFICATION, deletedAt: null },
        }),
      ]);
    return { registeredUsers, activeUsers, students, supervisors, pendingVerification };
  }
}
