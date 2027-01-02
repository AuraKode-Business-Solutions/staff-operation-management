"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { AuthShell } from "@/components/auth-shell";

function AcceptInviteClient() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = searchParams.get("token") ?? "";
  const [status, setStatus] = useState<"idle" | "loading" | "error" | "done">(
    "idle",
  );
  const [message, setMessage] = useState<string | null>(null);
  const [needsAuth, setNeedsAuth] = useState(false);

  const returnPath = `/invites/accept?token=${encodeURIComponent(token)}`;

  async function handleAccept() {
    if (!token) {
      setStatus("error");
      setMessage("Missing invitation token.");
      return;
    }
    setStatus("loading");
    setMessage(null);
    setNeedsAuth(false);

    const res = await fetch("/api/v1/invites/accept", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token }),
    });
    const body = (await res.json().catch(() => ({}))) as {
      organization?: { name: string };
      error?: { message?: string };
    };

    if (res.status === 401) {
      setNeedsAuth(true);
      setStatus("error");
      setMessage("Please sign in or create an account with the invited email first.");
      return;
    }
    if (!res.ok) {
      setStatus("error");
      setMessage(body.error?.message ?? "Unable to accept invitation.");
      return;
    }

    setStatus("done");
    setMessage(`Joined ${body.organization?.name ?? "organization"}.`);
    router.push("/employees");
    router.refresh();
  }

  return (
    <AuthShell
      eyebrow="Team invitation"
      title="Accept invitation"
      subtitle="Confirm to join the organization using your authenticated email address."
    >
      {message && (
        <div
          role="alert"
          className={`mb-4 rounded-[8px] border px-3.5 py-2.5 text-sm ${
            status === "done"
              ? "border-[var(--ok-border)] bg-[var(--ok-bg)] text-[var(--ok-text)]"
              : "border-[var(--err-border)] bg-[var(--err-bg)] text-[var(--err-text)]"
          }`}
        >
          {message}
        </div>
      )}

      <div className="space-y-3">
        <button
          type="button"
          disabled={status === "loading" || !token}
          onClick={() => void handleAccept()}
          className="h-[42px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_4px_12px_-4px_rgba(79,70,229,0.5)] disabled:opacity-60 transition-colors"
        >
          {status === "loading" ? "Accepting..." : "Accept invitation"}
        </button>

        {needsAuth && (
          <div className="flex gap-3 pt-1">
            <Link
              href={`/sign-in?next=${encodeURIComponent(returnPath)}`}
              className="flex h-[40px] flex-1 items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Sign in
            </Link>
            <Link
              href={`/sign-up?next=${encodeURIComponent(returnPath)}`}
              className="flex h-[40px] flex-1 items-center justify-center rounded-[8px] border border-[var(--border-strong)] bg-white px-3 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-subtle)]"
            >
              Create account
            </Link>
          </div>
        )}
      </div>
    </AuthShell>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense>
      <AcceptInviteClient />
    </Suspense>
  );
}
