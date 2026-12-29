/**
 * Shared API route response helpers with correlation IDs and consistent error envelopes.
 */

import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError, toErrorEnvelope } from "./errors";

export function createCorrelationId(request?: Request): string {
  const incoming = request?.headers.get("x-correlation-id");
  return incoming && incoming.length <= 128 ? incoming : randomUUID();
}

export function jsonOk<T>(
  data: T,
  correlationId: string,
  status = 200,
): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: {
      "x-correlation-id": correlationId,
      "cache-control": "no-store",
    },
  });
}

export function jsonError(err: unknown, correlationId: string): NextResponse {
  if (err instanceof ZodError) {
    const appErr = new AppError(
      "VALIDATION_ERROR",
      "Request validation failed.",
      {
        issues: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      },
    );
    const { status, body } = toErrorEnvelope(appErr, correlationId);
    return NextResponse.json(body, {
      status,
      headers: {
        "x-correlation-id": correlationId,
        "cache-control": "no-store",
      },
    });
  }

  const { status, body } = toErrorEnvelope(err, correlationId);
  return NextResponse.json(body, {
    status,
    headers: {
      "x-correlation-id": correlationId,
      "cache-control": "no-store",
    },
  });
}
