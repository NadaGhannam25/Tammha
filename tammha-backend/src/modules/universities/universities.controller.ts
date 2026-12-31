import { Controller, Get } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import { PrismaService } from '@/prisma/prisma.service';
import { catalogFor, isCustomUniversityCode } from './saudi-universities';
import { effectiveEmailDomains } from '@common/identity/university-email-domains';

export class UniversityOptionDto {
  @ApiProperty() id!: string;
  @ApiProperty({ example: 'Almaarefa University' }) name!: string;
  @ApiProperty({ example: 'Almaarefa University' }) nameEn!: string;
  @ApiProperty({ example: 'جامعة المعرفة' }) nameAr!: string;
  @ApiProperty({ example: 'UM' }) code!: string;
  @ApiPropertyOptional({ enum: ['PUBLIC', 'PRIVATE'], nullable: true })
  type!: 'PUBLIC' | 'PRIVATE' | null;
  @ApiProperty({
    description:
      'true = typed by a user at registration ("Other"); not offered in the registration list',
  })
  isCustom!: boolean;
  @ApiProperty({
    type: [String],
    example: ['um.edu.sa'],
    description:
      'Approved e-mail domains of the university (exact match, students and staff). Empty = registration is not open for it yet.',
  })
  emailDomains!: string[];
  @ApiProperty({
    description: 'true when new accounts can register (approved domains are configured)',
  })
  registrationOpen!: boolean;
}

/**
 * Public, read-only list used by the registration form to pick a universityId.
 * Listed Saudi universities are added at start-up (UniversitiesCatalogSeeder); a university
 * that is not listed is typed at registration (universityName) and marked isCustom.
 */
@Controller('universities')
@ApiTags('Universities')
export class UniversitiesController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'List active universities (public)' })
  @ApiOkResponse({ type: [UniversityOptionDto] })
  async list(): Promise<UniversityOptionDto[]> {
    const rows = await this.prisma.university.findMany({
      where: { isActive: true },
      select: { id: true, name: true, code: true, emailDomains: true },
      orderBy: { name: 'asc' },
    });
    return rows.map((row) => {
      const listed = catalogFor(row);
      const emailDomains = effectiveEmailDomains(row);
      return {
        ...row,
        emailDomains,
        registrationOpen: emailDomains.length > 0 && !isCustomUniversityCode(row.code),
        nameEn: listed?.en ?? row.name,
        nameAr: listed?.ar ?? row.name,
        type: listed?.type ?? null,
        isCustom: isCustomUniversityCode(row.code),
      };
    });
  }
}
