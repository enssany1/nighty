import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsEmail,
  IsEnum,
  Equals,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  Min,
  MaxLength,
  MinLength,
  ValidateIf,
  ValidateNested,
} from "class-validator";
import { Transform, Type } from "class-transformer";

export enum UserRoleDto { OWNER = "OWNER", ADMIN = "ADMIN", OPERATOR = "OPERATOR" }
export enum TeamRoleDto { LEAD = "LEAD", MEMBER = "MEMBER", VIEWER = "VIEWER" }
export enum DayRolloverDto { AUTOMATIC = "AUTOMATIC", MANUAL = "MANUAL" }
export enum TeamTemplateDto { THREE_SHIFTS = "THREE_SHIFTS", TWO_SHIFTS = "TWO_SHIFTS", COPY_ACTIVE = "COPY_ACTIVE" }
export enum UserStatusDto { ACTIVE = "ACTIVE", DISABLED = "DISABLED" }
export enum ShiftStatusDto { UPCOMING = "UPCOMING", ACTIVE = "ACTIVE", CLOSED = "CLOSED" }
export enum EntryTypeDto { UPDATE = "UPDATE", TODO = "TODO", FOLLOW = "FOLLOW" }
export enum FollowStatusDto { OPEN = "OPEN", COMPLETED = "COMPLETED" }
export enum AttachmentDispositionDto { INLINE = "INLINE", ATTACHMENT = "ATTACHMENT" }

export class LoginRequestDto {
  @ApiProperty({ type: String, example: "aisha" })
  @IsString() @Matches(/^[a-z0-9][a-z0-9._-]{2,79}$/)
  username!: string;

  @ApiProperty({ type: String, minLength: 8, writeOnly: true })
  @IsString() @MinLength(8)
  password!: string;
}

export class ChangePasswordRequestDto {
  @ApiProperty({ type: String, minLength: 8, writeOnly: true })
  @IsString() @MinLength(8)
  currentPassword!: string;

  /** The company's password rules decide the real minimum; this only rejects obvious mistakes early. */
  @ApiProperty({ type: String, minLength: 8, maxLength: 256, writeOnly: true })
  @IsString() @MinLength(8) @MaxLength(256)
  newPassword!: string;
}

export class CompanySummaryDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() name!: string;
}

export class TeamAccessDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() name!: string;
  @ApiProperty({ type: String }) @IsString() timezone!: string;
  @ApiPropertyOptional({ enum: TeamRoleDto, nullable: true, description: "Null for a company administrator who is not a member of the team." }) @IsOptional() @IsEnum(TeamRoleDto) role!: TeamRoleDto | null;
}

export class SessionResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() userId!: string;
  @ApiProperty({ type: String }) @IsString() displayName!: string;
  @ApiProperty({ enum: UserRoleDto }) @IsEnum(UserRoleDto) role!: UserRoleDto;
  @ApiProperty({ type: String }) @IsString() csrfToken!: string;
  @ApiProperty({ type: String, format: "date-time" }) @IsDateString() expiresAt!: string;
  @ApiProperty({ type: CompanySummaryDto }) @ValidateNested() @Type(() => CompanySummaryDto) company!: CompanySummaryDto;
  @ApiPropertyOptional({ type: TeamAccessDto, nullable: true }) @IsOptional() @ValidateNested() @Type(() => TeamAccessDto) team!: TeamAccessDto | null;
  @ApiProperty({ type: [TeamAccessDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => TeamAccessDto) teams!: TeamAccessDto[];
  @ApiProperty({ type: Boolean }) @IsBoolean() companyAdmin!: boolean;
  @ApiProperty({ type: Boolean }) @IsBoolean() teamAdmin!: boolean;
  @ApiProperty({ type: Boolean, description: "The person must replace a temporary or expired password before doing anything else" }) @IsBoolean() mustChangePassword!: boolean;
}

export class SwitchTeamRequestDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() teamId!: string;
}

export class CreateTeamRequestDto {
  @ApiProperty({ type: String }) @IsString() @Length(1, 80) name!: string;
  @ApiPropertyOptional({ type: String, example: "Asia/Muscat" }) @IsOptional() @IsString() @Length(1, 64) timezone?: string;
  @ApiPropertyOptional({ enum: TeamTemplateDto, default: TeamTemplateDto.THREE_SHIFTS }) @IsOptional() @IsEnum(TeamTemplateDto) template?: TeamTemplateDto;
}

export class UpdateTeamRequestDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @Length(1, 80) name?: string;
  @ApiPropertyOptional({ type: String, example: "Asia/Muscat" }) @IsOptional() @IsString() @Length(1, 64) timezone?: string;
  @ApiPropertyOptional({ enum: DayRolloverDto }) @IsOptional() @IsEnum(DayRolloverDto) dayRollover?: DayRolloverDto;
}

export class SetTeamMemberRequestDto {
  @ApiProperty({ enum: TeamRoleDto }) @IsEnum(TeamRoleDto) role!: TeamRoleDto;
}

export class UserResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() username!: string;
  @ApiProperty({ type: String }) @IsString() displayName!: string;
  @ApiProperty({ enum: UserRoleDto }) @IsEnum(UserRoleDto) role!: UserRoleDto;
  @ApiProperty({ enum: UserStatusDto }) @IsEnum(UserStatusDto) status!: UserStatusDto;
  @ApiProperty({ type: [String], format: "uuid" }) @IsArray() @IsUUID("4", { each: true }) shiftIds!: string[];
  @ApiPropertyOptional({ type: String, nullable: true }) @IsOptional() @IsString() email?: string | null;
  @ApiProperty({ type: Boolean }) @IsBoolean() mustChangePassword!: boolean;
  @ApiPropertyOptional({ type: String, format: "date-time", nullable: true, description: "Set while the account is locked after failed sign-ins" }) @IsOptional() @IsDateString() lockedUntil?: string | null;
}

export class CreateUserRequestDto {
  @ApiProperty({ type: String }) @Transform(({ value }) => typeof value === "string" ? value.trim().toLowerCase() : value) @Matches(/^[a-z0-9][a-z0-9._-]{2,79}$/) username!: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 160) displayName!: string;
  @ApiProperty({ enum: UserRoleDto }) @IsEnum(UserRoleDto) role!: UserRoleDto;
  @ApiProperty({ type: [String], format: "uuid" }) @IsArray() @IsUUID("4", { each: true }) shiftIds!: string[];
  @ApiPropertyOptional({ enum: TeamRoleDto, description: "Role in the team the administrator is working in. Defaults to Member." }) @IsOptional() @IsEnum(TeamRoleDto) teamRole?: TeamRoleDto;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254, description: "Work email for notifications; empty removes it" }) @IsOptional() @Transform(({ value }) => typeof value === "string" ? (value.trim().toLowerCase() || null) : value) @ValidateIf((_, value) => value !== null) @IsEmail({}, { message: "Enter a valid email address" }) @MaxLength(254) email?: string | null;
}

export class UpdateUserRequestDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @Length(1, 160) displayName?: string;
  @ApiPropertyOptional({ enum: UserRoleDto }) @IsOptional() @IsEnum(UserRoleDto) role?: UserRoleDto;
  @ApiPropertyOptional({ enum: UserStatusDto }) @IsOptional() @IsEnum(UserStatusDto) status?: UserStatusDto;
  @ApiPropertyOptional({ type: [String], format: "uuid" }) @IsOptional() @IsArray() @IsUUID("4", { each: true }) shiftIds?: string[];
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254, description: "Work email for notifications; empty removes it" }) @IsOptional() @Transform(({ value }) => typeof value === "string" ? (value.trim().toLowerCase() || null) : value) @ValidateIf((_, value) => value !== null) @IsEmail({}, { message: "Enter a valid email address" }) @MaxLength(254) email?: string | null;
}

export class UpdateProfileRequestDto {
  @ApiProperty({ type: String }) @IsString() @Length(1, 160) displayName!: string;
  @ApiPropertyOptional({ type: String, nullable: true, maxLength: 254, description: "Work email for notifications; empty removes it" }) @IsOptional() @Transform(({ value }) => typeof value === "string" ? (value.trim().toLowerCase() || null) : value) @ValidateIf((_, value) => value !== null) @IsEmail({}, { message: "Enter a valid email address" }) @MaxLength(254) email?: string | null;
}

export class TemporaryPasswordResponseDto {
  @ApiProperty({ type: String, writeOnly: true }) @IsString() temporaryPassword!: string;
}

export class ShiftDefinitionResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() name!: string;
  @ApiProperty({ type: Number, minimum: 0, maximum: 1439 }) @IsInt() @Min(0) @Max(1439) startMinute!: number;
  @ApiProperty({ type: Number, minimum: 0, maximum: 1439 }) @IsInt() @Min(0) @Max(1439) endMinute!: number;
  @ApiProperty({ type: Number, minimum: 1 }) @IsInt() @Min(1) position!: number;
  @ApiProperty({ type: Boolean }) @IsBoolean() active!: boolean;
}

export class SaveShiftDefinitionRequestDto {
  @ApiProperty({ type: String }) @IsString() @Length(1, 80) name!: string;
  @ApiProperty({ type: Number, minimum: 0, maximum: 1439 }) @IsInt() @Min(0) @Max(1439) startMinute!: number;
  @ApiProperty({ type: Number, minimum: 0, maximum: 1439 }) @IsInt() @Min(0) @Max(1439) endMinute!: number;
  @ApiProperty({ type: Boolean }) @IsBoolean() active!: boolean;
}

export class ReorderShiftsRequestDto {
  @ApiProperty({ type: [String], format: "uuid" }) @IsArray() @IsUUID("4", { each: true }) shiftIds!: string[];
}

export class TodoItemDto {
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() id?: string;
  @ApiProperty({ type: String }) @IsString() @MinLength(1) text!: string;
  @ApiPropertyOptional({ type: Boolean, default: false }) @IsOptional() @IsBoolean() completed?: boolean;
  @ApiProperty({ type: Number, minimum: 1 }) @IsInt() @Min(1) position!: number;
}

export class EntryResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ enum: EntryTypeDto }) @IsEnum(EntryTypeDto) type!: EntryTypeDto;
  @ApiProperty({ type: "object", additionalProperties: true }) @IsObject() editorDocument!: Record<string, unknown>;
  @ApiProperty({ type: String }) @IsString() plainText!: string;
  @ApiPropertyOptional({ enum: FollowStatusDto }) @IsOptional() @IsEnum(FollowStatusDto) followStatus?: FollowStatusDto;
  @ApiProperty({ type: [TodoItemDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => TodoItemDto) todoItems!: TodoItemDto[];
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() authorId!: string;
  @ApiProperty({ type: String, format: "date-time" }) @IsDateString() createdAt!: string;
}

export class CreateEntryRequestDto {
  @ApiProperty({ enum: EntryTypeDto }) @IsEnum(EntryTypeDto) type!: EntryTypeDto;
  @ApiProperty({ type: "object", additionalProperties: true }) @IsObject() editorDocument!: Record<string, unknown>;
  @ApiProperty({ type: String }) @IsString() @MinLength(1) plainText!: string;
  @ApiPropertyOptional({ type: [TodoItemDto] }) @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => TodoItemDto) todoItems?: TodoItemDto[];
  @ApiPropertyOptional({ type: [String], format: "uuid" }) @IsOptional() @IsArray() @IsUUID("4", { each: true }) tagIds?: string[];
  @ApiPropertyOptional({ type: Boolean, description: "Marks a save made automatically while the author is still typing." }) @IsOptional() @IsBoolean() autosave?: boolean;
}

export class ToggleTodoRequestDto {
  @ApiProperty({ type: Boolean }) @IsBoolean() completed!: boolean;
}

export class ShiftCanvasDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() name!: string;
  @ApiProperty({ enum: ShiftStatusDto }) @IsEnum(ShiftStatusDto) status!: ShiftStatusDto;
  @ApiProperty({ type: Boolean }) @IsBoolean() writable!: boolean;
  @ApiProperty({ type: [EntryResponseDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => EntryResponseDto) entries!: EntryResponseDto[];
}

export class CanvasResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() operationalDayId!: string;
  @ApiProperty({ type: String, format: "date" }) @IsDateString() operationalDate!: string;
  @ApiProperty({ type: [ShiftCanvasDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => ShiftCanvasDto) shifts!: ShiftCanvasDto[];
}

export class HandoverResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() closedShiftId!: string;
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() openedShiftId!: string;
  @ApiProperty({ type: Number, minimum: 0 }) @IsInt() @Min(0) transferredFollowCount!: number;
  @ApiProperty({ type: Boolean }) @IsBoolean() alreadyCompleted!: boolean;
}

export class UpdateFollowStatusRequestDto {
  @ApiProperty({ enum: FollowStatusDto }) @IsEnum(FollowStatusDto) status!: FollowStatusDto;
}

export class TagResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @Matches(/^[a-z0-9][a-z0-9-]{0,79}$/) name!: string;
  @ApiProperty({ type: Number, minimum: 1 }) @IsInt() @Min(1) position!: number;
  @ApiProperty({ type: Boolean }) @IsBoolean() archived!: boolean;
}

export class SaveTagRequestDto {
  /** Spaces, capitals and a leading # are tidied by the server; see normalizeTagName. */
  @ApiProperty({ type: String, example: "Network issues" }) @IsString() @Length(1, 120) name!: string;
}

export class UpdateTagRequestDto {
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() @Length(1, 80) name?: string;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() archived?: boolean;
}

export class ReorderTagsRequestDto {
  @ApiProperty({ type: [String], format: "uuid" }) @IsArray() @IsUUID("4", { each: true }) tagIds!: string[];
}

export class CreateTagPostRequestDto {
  @ApiProperty({ type: "object", additionalProperties: true }) @IsObject() editorDocument!: Record<string, unknown>;
}

export class AttachmentResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiProperty({ type: String }) @IsString() originalName!: string;
  @ApiProperty({ type: String }) @IsString() mimeType!: string;
  @ApiProperty({ type: Number, minimum: 1 }) @IsInt() @Min(1) byteSize!: number;
  @ApiProperty({ enum: AttachmentDispositionDto }) @IsEnum(AttachmentDispositionDto) disposition!: AttachmentDispositionDto;
  @ApiProperty({ type: String }) @IsString() downloadUrl!: string;
}

export class SearchResultDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() entryId!: string;
  @ApiProperty({ type: String, format: "date" }) @IsDateString() operationalDate!: string;
  @ApiProperty({ type: String }) @IsString() shiftName!: string;
  @ApiProperty({ enum: EntryTypeDto }) @IsEnum(EntryTypeDto) type!: EntryTypeDto;
  @ApiProperty({ type: String }) @IsString() plainText!: string;
}

export class SearchResponseDto {
  @ApiProperty({ type: [SearchResultDto] }) @IsArray() @ValidateNested({ each: true }) @Type(() => SearchResultDto) items!: SearchResultDto[];
  @ApiPropertyOptional({ type: String }) @IsOptional() @IsString() nextCursor?: string;
}

export class SettingResponseDto {
  @ApiProperty({ type: String }) @IsString() key!: string;
  @ApiProperty({ type: "object", additionalProperties: true }) value!: unknown;
  @ApiProperty({ type: String, format: "date-time" }) @IsDateString() updatedAt!: string;
}

export class GeneralSettingsRequestDto {
  @ApiProperty({ type: String }) @IsString() @Length(1, 80) applicationName!: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 160) subtitle!: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 80) timezone!: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 40) dateFormat!: string;
  @ApiProperty({ enum: ["12-hour", "24-hour"] }) @IsIn(["12-hour", "24-hour"]) timeFormat!: "12-hour" | "24-hour";
  @ApiProperty({ enum: ["current-operational-day"] }) @Equals("current-operational-day") defaultLanding!: "current-operational-day";
}

/** 0 (meaning "off") or a whole number from min to max. */
const zeroOr = (min: number, max: number) => [0, ...Array.from({ length: max - min + 1 }, (_, i) => i + min)];

export class SecuritySettingsRequestDto {
  @ApiProperty({ type: Number, enum: [30] }) @Equals(30) sessionIdleMinutes!: 30;
  @ApiProperty({ type: Number, minimum: 8, maximum: 128 }) @IsInt() @Min(8) @Max(128) passwordMinLength!: number;
  @ApiPropertyOptional({ type: Boolean, description: "Require lower and upper case letters, a digit and a symbol" }) @IsOptional() @IsBoolean() passwordRequireMix?: boolean;
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 24, description: "How many earlier passwords cannot be reused; 0 allows reuse" }) @IsOptional() @IsInt() @Min(0) @Max(24) passwordHistoryCount?: number;
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 730, description: "Days before a password must be changed; 0 never, otherwise 30 to 730" }) @IsOptional() @IsInt() @IsIn(zeroOr(30, 730), { message: "passwordMaxAgeDays must be 0 or between 30 and 730" }) passwordMaxAgeDays?: number;
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 20, description: "Failed sign-ins before the account locks; 0 never, otherwise 3 to 20" }) @IsOptional() @IsInt() @IsIn(zeroOr(3, 20), { message: "lockoutAttempts must be 0 or between 3 and 20" }) lockoutAttempts?: number;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 1440, description: "Minutes an account stays locked" }) @IsOptional() @IsInt() @Min(1) @Max(1440) lockoutMinutes?: number;
}

export class RetentionSettingsRequestDto {
  @ApiProperty({ type: Number, minimum: 1, maximum: 3650 }) @IsInt() @Min(1) @Max(3650) retentionDays!: number;
  @ApiPropertyOptional({ type: Boolean, description: "Delete expired operational days automatically once a day" }) @IsOptional() @IsBoolean() retentionAutomatic?: boolean;
}

export class UpdateBrandingRequestDto {
  @ApiProperty({ type: String, maxLength: 160 }) @IsString() @Length(1, 160) companyName!: string;
  @ApiPropertyOptional({ type: String, nullable: true, example: "#1f6f4a", description: "Hex colour for buttons and highlights; null restores the default" }) @IsOptional() @IsString() accentColor?: string | null;
}

export class NotificationSettingsRequestDto {
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() teamsOnHandover?: boolean;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() emailIncomingShift?: boolean;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() emailLeads?: boolean;
  @ApiPropertyOptional({ type: Boolean }) @IsOptional() @IsBoolean() digestEnabled?: boolean;
  @ApiPropertyOptional({ type: Number, minimum: 0, maximum: 23, description: "Local hour of the team's time zone" }) @IsOptional() @IsInt() @Min(0) @Max(23) digestHour?: number;
  @ApiPropertyOptional({ type: Number, minimum: 1, maximum: 60 }) @IsOptional() @IsInt() @Min(1) @Max(60) digestMinDays?: number;
}

export class TeamsWebhookRequestDto {
  @ApiProperty({ type: String, maxLength: 2048, description: "A Microsoft Teams Workflows (or incoming webhook) address" }) @IsString() @Length(10, 2048) url!: string;
}

export enum SsoProviderDto { ENTRA = "ENTRA", GOOGLE = "GOOGLE", OIDC = "OIDC" }

export class SsoStartRequestDto {
  @ApiProperty({ type: String, example: "aisha@bank.com" }) @IsString() @Length(3, 254) email!: string;
}

export class SsoSettingsRequestDto {
  @ApiProperty({ enum: SsoProviderDto }) @IsEnum(SsoProviderDto) provider!: SsoProviderDto;
  @ApiPropertyOptional({ type: String, description: "Microsoft Entra Directory (tenant) ID" }) @IsOptional() @IsString() @Length(1, 120) tenant?: string;
  @ApiPropertyOptional({ type: String, description: "Issuer address for other OpenID Connect providers" }) @IsOptional() @IsString() @Length(1, 500) issuer?: string;
  @ApiProperty({ type: String }) @IsString() @Length(1, 500) clientId!: string;
  @ApiPropertyOptional({ type: String, writeOnly: true, description: "Leave out to keep the saved secret" }) @IsOptional() @IsString() @Length(1, 2000) clientSecret?: string;
  @ApiProperty({ type: [String], example: ["bank.com"] }) @IsArray() @IsString({ each: true }) @Length(1, 253, { each: true }) emailDomains!: string[];
  @ApiProperty({ type: Boolean }) @IsBoolean() enabled!: boolean;
  @ApiProperty({ type: Boolean, description: "Refuse password sign-in for everyone but owners" }) @IsBoolean() ssoOnly!: boolean;
  @ApiProperty({ type: Boolean, description: "Create an account, with no team, the first time someone from the company signs in" }) @IsBoolean() autoCreateUsers!: boolean;
}

export class AuditEventResponseDto {
  @ApiProperty({ type: String, format: "uuid" }) @IsUUID() id!: string;
  @ApiPropertyOptional({ type: String, format: "uuid" }) @IsOptional() @IsUUID() actorUserId?: string;
  @ApiProperty({ type: String }) @IsString() action!: string;
  @ApiProperty({ type: String }) @IsString() entityType!: string;
  @ApiProperty({ type: String }) @IsString() entityId!: string;
  @ApiPropertyOptional({ type: "object", additionalProperties: true }) @IsOptional() before?: unknown;
  @ApiPropertyOptional({ type: "object", additionalProperties: true }) @IsOptional() after?: unknown;
  @ApiPropertyOptional({ type: "object", additionalProperties: true }) @IsOptional() metadata?: unknown;
  @ApiProperty({ type: String, format: "date-time" }) @IsDateString() createdAt!: string;
}

export const NIGHTY_OPENAPI_MODELS = [
  LoginRequestDto, ChangePasswordRequestDto, SessionResponseDto, UserResponseDto, CreateUserRequestDto,
  UpdateUserRequestDto, UpdateProfileRequestDto, TemporaryPasswordResponseDto,
  ShiftDefinitionResponseDto, SaveShiftDefinitionRequestDto, ReorderShiftsRequestDto, TodoItemDto,
  EntryResponseDto, CreateEntryRequestDto, ToggleTodoRequestDto, ShiftCanvasDto, CanvasResponseDto,
  HandoverResponseDto, UpdateFollowStatusRequestDto, TagResponseDto, SaveTagRequestDto,
  UpdateTagRequestDto, ReorderTagsRequestDto, CreateTagPostRequestDto, AttachmentResponseDto,
  SearchResultDto, SearchResponseDto, SettingResponseDto, GeneralSettingsRequestDto,
  SecuritySettingsRequestDto, RetentionSettingsRequestDto, AuditEventResponseDto,
] as const;
