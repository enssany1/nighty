import { BadRequestException, Controller, Get, Inject, Query, Req, Res } from "@nestjs/common";
import { ApiCookieAuth, ApiQuery, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { AllowViewer } from "../common/decorators/roles.decorator";
import { PrismaService } from "../database/prisma.service";
import { AuditService } from "../audit/audit.service";
import { requestMetadata } from "../audit/request-metadata";
import { toPdf, toXlsx, type ReportMeta, type Table } from "./report-export";
import { ReportsService, type EntryRow, type OpenFollowRow, type ReportScope, type ShiftRow } from "./reports.service";

type Format = "json" | "xlsx" | "pdf";
const DEFAULT_ACCENT = "#1f7443";

const openFollowColumns: Table<OpenFollowRow>["columns"] = [
  { key: "team", label: "Team", excelWidth: 18, pdfWeight: 10 },
  { key: "text", label: "Follow", excelWidth: 60, pdfWeight: 38 },
  { key: "raisedBy", label: "Raised by", excelWidth: 20, pdfWeight: 11 },
  { key: "raisedAt", label: "Raised", excelWidth: 18, pdfWeight: 12 },
  { key: "raisedShift", label: "In shift", excelWidth: 14, pdfWeight: 8 },
  { key: "daysOpen", label: "Days open", excelWidth: 11, pdfWeight: 8, align: "right" },
  { key: "handovers", label: "Handovers", excelWidth: 11, pdfWeight: 8, align: "right" },
  { key: "nowIn", label: "Now in", excelWidth: 24, pdfWeight: 13 },
];
const shiftColumns: Table<ShiftRow>["columns"] = [
  { key: "team", label: "Team", excelWidth: 18, pdfWeight: 9 },
  { key: "date", label: "Date", excelWidth: 12, pdfWeight: 8 },
  { key: "shift", label: "Shift", excelWidth: 12, pdfWeight: 7 },
  { key: "hours", label: "Hours", excelWidth: 12, pdfWeight: 8 },
  { key: "status", label: "Status", excelWidth: 12, pdfWeight: 7 },
  { key: "handedOverAt", label: "Handed over", excelWidth: 18, pdfWeight: 11 },
  { key: "people", label: "On shift", excelWidth: 34, pdfWeight: 17 },
  { key: "updates", label: "Updates", excelWidth: 9, pdfWeight: 6, align: "right" },
  { key: "todosDone", label: "To-dos done", excelWidth: 11, pdfWeight: 7, align: "right" },
  { key: "todosTotal", label: "To-dos", excelWidth: 8, pdfWeight: 5, align: "right" },
  { key: "followsRaised", label: "Raised", excelWidth: 13, pdfWeight: 6, align: "right" },
  { key: "followsCompleted", label: "Completed", excelWidth: 11, pdfWeight: 7, align: "right" },
  { key: "followsCarriedOver", label: "Carried over", excelWidth: 12, pdfWeight: 7, align: "right" },
];
const entryColumns: Table<EntryRow>["columns"] = [
  { key: "team", label: "Team", excelWidth: 18, pdfWeight: 9 },
  { key: "date", label: "Date", excelWidth: 12, pdfWeight: 7 },
  { key: "shift", label: "Shift", excelWidth: 12, pdfWeight: 7 },
  { key: "time", label: "Written", excelWidth: 18, pdfWeight: 10 },
  { key: "author", label: "By", excelWidth: 20, pdfWeight: 10 },
  { key: "type", label: "Type", excelWidth: 12, pdfWeight: 7 },
  { key: "status", label: "Status", excelWidth: 12, pdfWeight: 7 },
  { key: "text", label: "Entry", excelWidth: 80, pdfWeight: 43 },
];

function format(value: string | undefined): Format {
  if (value === undefined || value === "json" || value === "xlsx" || value === "pdf") return value ?? "json";
  throw new BadRequestException("format must be json, xlsx or pdf");
}
function scopeOf(value: string | undefined): ReportScope {
  if (value === undefined || value === "team" || value === "company") return value ?? "team";
  throw new BadRequestException("scope must be team or company");
}
const slug = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "report";

@ApiTags("reports")
@ApiCookieAuth("nighty_session")
@AllowViewer()
@Controller("reports")
export class ReportsController {
  constructor(
    @Inject(ReportsService) private readonly reports: ReportsService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get("open-follows")
  @ApiQuery({ name: "scope", required: false, enum: ["team", "company"] })
  @ApiQuery({ name: "format", required: false, enum: ["json", "xlsx", "pdf"] })
  async openFollows(@Req() request: Request, @Res() response: Response, @Query("scope") scope?: string, @Query("format") requested?: string) {
    const kind = format(requested);
    const report = await this.reports.openFollows(request.auth!, scopeOf(scope));
    if (kind === "json") { response.json(report); return; }
    const meta = await this.meta(request, report.title, report.scope, report.generatedAt);
    const tables = [{ name: "Open Follows", columns: openFollowColumns, rows: report.rows, empty: "No open Follows. Every Follow has been completed." }] as Array<Table<object>>;
    await this.send(request, response, kind, meta, tables, `open-follows-${slug(report.scope)}-${report.generatedAt.slice(0, 10)}`, { report: "open-follows", scope: scope ?? "team", rows: report.rows.length });
  }

  @Get("handovers")
  @ApiQuery({ name: "from", required: true, example: "2026-11-01" })
  @ApiQuery({ name: "to", required: true, example: "2026-11-30" })
  @ApiQuery({ name: "scope", required: false, enum: ["team", "company"] })
  @ApiQuery({ name: "format", required: false, enum: ["json", "xlsx", "pdf"] })
  async handovers(@Req() request: Request, @Res() response: Response, @Query("from") from?: string, @Query("to") to?: string, @Query("scope") scope?: string, @Query("format") requested?: string) {
    const kind = format(requested);
    const report = await this.reports.handovers(request.auth!, scopeOf(scope), from, to);
    if (kind === "json") { response.json(report); return; }
    const meta = { ...(await this.meta(request, report.title, report.scope, report.generatedAt)), period: `${report.from} to ${report.to}` };
    const tables = [
      { name: "Shifts", columns: shiftColumns, rows: report.shifts, empty: "No shifts in this period." },
      { name: "Entries", columns: entryColumns, rows: report.entries, empty: "No entries in this period." },
    ] as Array<Table<object>>;
    await this.send(request, response, kind, meta, tables, `handovers-${slug(report.scope)}-${report.from}-to-${report.to}`, { report: "handovers", scope: scope ?? "team", from: report.from, to: report.to, rows: report.shifts.length });
  }

  private async meta(request: Request, title: string, scope: string, generatedAt: string): Promise<ReportMeta> {
    const auth = request.auth!;
    const branding = await this.prisma.companyBranding.findUnique({ where: { companyId: auth.user.companyId }, select: { accentColor: true } });
    return { title, scope, generatedAt, companyName: auth.company.name, generatedBy: auth.user.displayName, accentColor: branding?.accentColor ?? DEFAULT_ACCENT };
  }

  /** Exports leave the system, so each one is recorded in the audit trail. */
  private async send(request: Request, response: Response, kind: "xlsx" | "pdf", meta: ReportMeta, tables: Array<Table<object>>, name: string, details: Record<string, string | number>) {
    const data = kind === "xlsx" ? await toXlsx(meta, tables) : await toPdf(meta, tables);
    const auth = request.auth!;
    await this.audit.write(this.prisma, {
      companyId: auth.user.companyId, actorUserId: auth.user.id, action: "REPORT_EXPORTED", entityType: "Report", entityId: String(details.report),
      after: { ...details, format: kind, ...(auth.team ? { teamId: auth.team.id } : {}) }, metadata: requestMetadata(request),
    });
    response.setHeader("Content-Type", kind === "xlsx" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : "application/pdf");
    response.setHeader("Content-Disposition", `attachment; filename="${name}.${kind}"`);
    response.setHeader("Content-Length", data.length);
    response.setHeader("Cache-Control", "no-store");
    response.end(data);
  }
}
