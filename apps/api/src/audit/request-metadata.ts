import type { Request } from "express";
import type { AuditMetadata } from "./audit.service";

/** Who did something and from where, for the audit trail. */
export function requestMetadata(request: Request): AuditMetadata {
  const requestId = request.header("x-request-id")?.slice(0, 128);
  const userAgent = request.header("user-agent")?.slice(0, 500);
  return {
    ...(requestId ? { requestId } : {}),
    ...(request.auth?.sessionId ? { sessionId: request.auth.sessionId } : {}),
    ...(request.ip ? { ipAddress: request.ip } : {}),
    ...(userAgent ? { userAgent } : {}),
  };
}
