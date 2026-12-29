/**
 * Canonical API/domain error taxonomy.
 * Matches docs/product-spec.md Section 5.
 */

export const ERROR_STATUS_MAP = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  TENANT_SCOPE_MISMATCH: 403,
  CAPABILITY_DISABLED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  IDEMPOTENCY_CONFLICT: 409,
  POLICY_AMBIGUOUS: 422,
  RATE_LIMITED: 429,
  DEPENDENCY_UNAVAILABLE: 503,
  INTERNAL_ERROR: 500,
} as const;

export type AppErrorCode = keyof typeof ERROR_STATUS_MAP;

export class AppError extends Error {
  readonly code: AppErrorCode;
  readonly httpStatus: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: AppErrorCode,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.httpStatus = ERROR_STATUS_MAP[code];
    this.details = details;
  }
}

export interface ErrorEnvelope {
  error: {
    code: AppErrorCode;
    message: string;
    correlationId: string;
    details?: Record<string, unknown>;
  };
}

export function toErrorEnvelope(
  err: unknown,
  correlationId: string,
): { status: number; body: ErrorEnvelope } {
  if (err instanceof AppError) {
    return {
      status: err.httpStatus,
      body: {
        error: {
          code: err.code,
          message: err.message,
          correlationId,
          ...(err.details ? { details: err.details } : {}),
        },
      },
    };
  }

  return {
    status: 500,
    body: {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred.",
        correlationId,
      },
    },
  };
}
