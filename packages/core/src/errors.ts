export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly httpStatus = 400,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
  }
}

/** Recognize AppError even when `instanceof` fails (duplicate module instances). */
export function isAppError(err: unknown): err is AppError {
  if (err instanceof AppError) return true;
  if (typeof err !== "object" || err === null) return false;
  const candidate = err as AppError;
  return (
    candidate.name === "AppError" &&
    typeof candidate.code === "string" &&
    typeof candidate.httpStatus === "number" &&
    typeof candidate.message === "string"
  );
}

export const Codes = {
  DRAFT_NOT_FOUND: "DRAFT_NOT_FOUND",
  VERSION_MISMATCH: "VERSION_MISMATCH",
  APPROVAL_REQUIRED: "APPROVAL_REQUIRED",
  AUTHORIZATION_EXPIRED: "AUTHORIZATION_EXPIRED",
  AUTHORIZATION_REQUIRED: "AUTHORIZATION_REQUIRED",
  MCP_PUBLISH_NOT_ALLOWED: "MCP_PUBLISH_NOT_ALLOWED",
  DUPLICATE_POST: "DUPLICATE_POST",
  HASH_MISMATCH: "HASH_MISMATCH",
  MEDIA_NOT_FOUND: "MEDIA_NOT_FOUND",
  PLATFORM_ACCOUNT_NOT_FOUND: "PLATFORM_ACCOUNT_NOT_FOUND",
  MEDIA_PUBLISH_NOT_SUPPORTED: "MEDIA_PUBLISH_NOT_SUPPORTED",
  PUBLICATION_IN_PROGRESS: "PUBLICATION_IN_PROGRESS",
  AMBIGUOUS_PUBLICATION_UNRESOLVED: "AMBIGUOUS_PUBLICATION_UNRESOLVED",
  CONTENT_PUBLICATION_IN_PROGRESS: "CONTENT_PUBLICATION_IN_PROGRESS",
} as const;