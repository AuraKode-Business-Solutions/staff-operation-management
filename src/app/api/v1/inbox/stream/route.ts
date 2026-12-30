import { requireSessionContext } from "@/server/auth-context";
import { handleCorsPreflight, withCorsHeaders } from "@/server/cors";
import { AppError } from "@/server/errors";
import { createCorrelationId, jsonError } from "@/server/http";
import {
  shouldDeliverInboxEvent,
  subscribeInboxChanges,
} from "@/server/realtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export function OPTIONS(request: Request) {
  return handleCorsPreflight(request);
}

export async function GET(request: Request) {
  const correlationId = createCorrelationId(request);
  let ctx;
  try {
    ctx = await requireSessionContext(request.headers);
    if (!ctx.activeMembership) {
      throw new AppError("FORBIDDEN", "Select an organization first.");
    }
  } catch (err) {
    return withCorsHeaders(request, jsonError(err, correlationId));
  }

  const actor = {
    userId: ctx.userId,
    organizationId: ctx.activeMembership.organizationId,
    role: ctx.activeMembership.role,
    workplaceId: ctx.activeMembership.workplaceId,
  };

  const encoder = new TextEncoder();
  let cleanup: (() => void) | null = null;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      const safeEnqueue = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          // Client already closed stream
          cleanup?.();
        }
      };

      // Send initial ready event so the client knows streaming is live.
      safeEnqueue(
        `event: ready\ndata: ${JSON.stringify({
          organizationId: actor.organizationId,
          workplaceId: actor.workplaceId,
          at: new Date().toISOString(),
        })}\n\n`,
      );

      const unsubscribe = subscribeInboxChanges((event) => {
        if (!shouldDeliverInboxEvent(event, actor)) return;
        // Minimal scoped hint only — client refetches through authorized REST APIs.
        safeEnqueue(
          `event: inbox_change\ndata: ${JSON.stringify({
            entityType: event.entityType,
            entityId: event.entityId,
            action: event.action,
            at: event.at,
          })}\n\n`,
        );
      });

      const keepAlive = setInterval(() => {
        safeEnqueue(`: ping ${Date.now()}\n\n`);
      }, 15_000);

      let closed = false;
      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(keepAlive);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Ignore double close
        }
      };

      request.signal.addEventListener("abort", () => {
        cleanup?.();
      });
    },
    cancel() {
      cleanup?.();
    },
  });

  const response = new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });

  return withCorsHeaders(request, response);
}
