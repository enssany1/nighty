import { ArgumentsHost, BadRequestException, Body, Catch, PayloadTooLargeException, Controller, Delete, ExceptionFilter, Get, Inject, Put, Req, Res, UploadedFile, UseFilters, UseInterceptors } from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { ApiCookieAuth, ApiTags } from "@nestjs/swagger";
import type { Request, Response } from "express";
import { memoryStorage, MulterError } from "multer";
import { AllowDuringPasswordChange, AllowViewer, Roles } from "../common/decorators/roles.decorator";
import { Public } from "../common/decorators/public.decorator";
import { UpdateBrandingRequestDto } from "../common/dto/contracts";
import { companyId } from "../common/tenancy";
import { UserRole } from "../generated/prisma/enums";
import { requestMetadata } from "../audit/request-metadata";
import { BrandingService, MAX_LOGO_BYTES } from "./branding.service";

@Catch(MulterError, PayloadTooLargeException)
class LogoUploadFilter implements ExceptionFilter {
  catch(error: MulterError | PayloadTooLargeException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const tooLarge = error instanceof PayloadTooLargeException || error.code === "LIMIT_FILE_SIZE";
    const status = tooLarge ? 413 : 400;
    response.status(status).json({ statusCode: status, message: tooLarge ? "The logo must be 256 KB or smaller" : error.message, error: tooLarge ? "Payload Too Large" : "Bad Request" });
  }
}

function sendLogo(request: Request, response: Response, logo: { data: Buffer; mimeType: string; etag: string }) {
  const etag = `"${logo.etag}"`;
  response.setHeader("Cache-Control", "private, max-age=300");
  response.setHeader("ETag", etag);
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (request.header("if-none-match") === etag) { response.status(304).end(); return; }
  response.setHeader("Content-Type", logo.mimeType);
  response.setHeader("Content-Length", logo.data.length);
  response.end(logo.data);
}

@ApiTags("branding")
@Controller("branding")
@UseFilters(LogoUploadFilter)
export class BrandingController {
  constructor(@Inject(BrandingService) private readonly branding: BrandingService) {}

  @Public()
  @Get("public")
  publicBranding() { return this.branding.publicBranding(); }

  @Public()
  @Get("public/logo")
  async publicLogo(@Req() request: Request, @Res() response: Response) {
    const branding = await this.branding.publicBranding();
    if (!branding?.logoVersion) { response.status(404).json({ statusCode: 404, message: "No logo" }); return; }
    sendLogo(request, response, await this.branding.logo(branding.companyId));
  }

  @ApiCookieAuth("nighty_session")
  @AllowViewer()
  @AllowDuringPasswordChange()
  @Get()
  get(@Req() request: Request) { return this.branding.get(companyId(request)); }

  @ApiCookieAuth("nighty_session")
  @AllowViewer()
  @AllowDuringPasswordChange()
  @Get("logo")
  async logo(@Req() request: Request, @Res() response: Response) { sendLogo(request, response, await this.branding.logo(companyId(request))); }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Put()
  update(@Req() request: Request, @Body() body: UpdateBrandingRequestDto) {
    return this.branding.update(companyId(request), request.auth!.user.id, body, requestMetadata(request));
  }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Put("logo")
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage(), limits: { fileSize: MAX_LOGO_BYTES, files: 1, fields: 0 } }))
  setLogo(@Req() request: Request, @UploadedFile() file: Express.Multer.File | undefined) {
    if (!file) throw new BadRequestException("Choose a logo file");
    return this.branding.setLogo(companyId(request), request.auth!.user.id, file.buffer, requestMetadata(request));
  }

  @ApiCookieAuth("nighty_session")
  @Roles(UserRole.ADMIN)
  @Delete("logo")
  removeLogo(@Req() request: Request) { return this.branding.removeLogo(companyId(request), request.auth!.user.id, requestMetadata(request)); }
}
