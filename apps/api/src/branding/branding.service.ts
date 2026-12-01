import { createHash } from "node:crypto";
import { BadRequestException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import { PrismaService } from "../database/prisma.service";
import { AuditService, type AuditMetadata } from "../audit/audit.service";

export const MAX_LOGO_BYTES = 256 * 1024;

/** Recognises the image by its first bytes, never by the file name or the browser's claim. SVG is refused: it can carry script. */
export function logoType(data: Buffer): "image/png" | "image/jpeg" | "image/webp" | null {
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return "image/jpeg";
  if (data.length >= 12 && data.subarray(0, 4).toString("ascii") === "RIFF" && data.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  return null;
}

function luminance(hex: string) {
  const channel = (index: number) => {
    const value = parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Contrast of a colour against white text, as WCAG measures it. */
export function contrastWithWhite(hex: string) { return 1.05 / (luminance(hex) + 0.05); }

/** Accent colours carry white text on buttons, so they must keep at least 4.5:1 contrast with white. */
export function normalizeAccent(value: string | null | undefined): string | null {
  if (value === null || value === undefined || value === "") return null;
  const hex = value.trim().toLowerCase();
  if (!/^#[0-9a-f]{6}$/.test(hex)) throw new BadRequestException("Accent colour must be a hex colour such as #1f6f4a");
  if (contrastWithWhite(hex) < 4.5) throw new BadRequestException("This colour is too light for white button text. Choose a darker shade (contrast with white of at least 4.5:1).");
  return hex;
}

@Injectable()
export class BrandingService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  async get(companyId: string, client: Pick<PrismaService, "company"> = this.prisma) {
    const company = await client.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { name: true, branding: { select: { accentColor: true, logoSha256: true } } },
    });
    return { companyName: company.name, accentColor: company.branding?.accentColor ?? null, logoVersion: company.branding?.logoSha256?.slice(0, 16) ?? null };
  }

  /** Branding shown on the sign-in page. Only for an installation with exactly one company, so an installation with several companies never lists them. */
  async publicBranding() {
    const companies = await this.prisma.company.findMany({ where: { status: "ACTIVE" }, select: { id: true }, take: 2 });
    return companies.length === 1 ? { companyId: companies[0]!.id, ...(await this.get(companies[0]!.id)) } : null;
  }

  async logo(companyId: string) {
    const branding = await this.prisma.companyBranding.findUnique({ where: { companyId }, select: { logo: true, logoMimeType: true, logoSha256: true } });
    if (!branding?.logo || !branding.logoMimeType) throw new NotFoundException("This company has no logo");
    return { data: Buffer.from(branding.logo), mimeType: branding.logoMimeType, etag: branding.logoSha256 ?? "" };
  }

  async update(companyId: string, actorUserId: string, input: { companyName: string; accentColor?: string | null }, metadata: AuditMetadata) {
    const name = input.companyName.trim();
    if (!name) throw new BadRequestException("Company name is required");
    const accentColor = normalizeAccent(input.accentColor);
    return this.prisma.$transaction(async (tx) => {
      const before = await tx.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true, branding: { select: { accentColor: true } } } });
      await tx.company.update({ where: { id: companyId }, data: { name } });
      await tx.companyBranding.upsert({ where: { companyId }, create: { companyId, accentColor }, update: { accentColor } });
      await this.audit.write(tx, {
        companyId, actorUserId, action: "BRANDING_UPDATED", entityType: "Company", entityId: companyId, metadata,
        before: { companyName: before.name, accentColor: before.branding?.accentColor ?? null }, after: { companyName: name, accentColor },
      });
      return this.get(companyId, tx);
    });
  }

  async setLogo(companyId: string, actorUserId: string, data: Buffer, metadata: AuditMetadata) {
    if (data.length === 0) throw new BadRequestException("The logo file is empty");
    if (data.length > MAX_LOGO_BYTES) throw new BadRequestException("The logo must be 256 KB or smaller");
    const mimeType = logoType(data);
    if (!mimeType) throw new BadRequestException("The logo must be a PNG, JPEG or WebP image");
    const sha = createHash("sha256").update(data).digest("hex");
    await this.prisma.$transaction(async (tx) => {
      const bytes = new Uint8Array(data);
      await tx.companyBranding.upsert({ where: { companyId }, create: { companyId, logo: bytes, logoMimeType: mimeType, logoSha256: sha }, update: { logo: bytes, logoMimeType: mimeType, logoSha256: sha } });
      await this.audit.write(tx, { companyId, actorUserId, action: "BRANDING_LOGO_UPDATED", entityType: "Company", entityId: companyId, after: { mimeType, bytes: data.length, sha256: sha }, metadata });
    });
    return this.get(companyId);
  }

  async removeLogo(companyId: string, actorUserId: string, metadata: AuditMetadata) {
    await this.prisma.$transaction(async (tx) => {
      await tx.companyBranding.updateMany({ where: { companyId }, data: { logo: null, logoMimeType: null, logoSha256: null } });
      await this.audit.write(tx, { companyId, actorUserId, action: "BRANDING_LOGO_REMOVED", entityType: "Company", entityId: companyId, metadata });
    });
    return this.get(companyId);
  }
}
