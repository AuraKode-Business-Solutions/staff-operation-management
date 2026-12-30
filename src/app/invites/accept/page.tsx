"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";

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
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-4 py-12">
      <div className="rounded-lg border border-[var(--border)] bg-white p-6 shadow-sm">
        <h1 className="text-xl font-semibold text-slate-900">
          Accept invitation
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Confirm to join the organization using your authenticated email address.
        </p>

        {message && (
          <div
            role="alert"
            className="mt-4 rounded-md bg-[var(--err-bg)] px-3 py-2 text-sm text-[var(--err-text)]"
          >
            {message}
          </div>
        )}

        <div className="mt-6 space-y-3">
          <button
            type="button"
            disabled={status === "loading" || !token}
            onClick={() => void handleAccept()}
            className="w-full rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {status === "loading" ? "Accepting..." : "Accept invitation"}
          </button>

          {needsAuth && (
            <div className="flex gap-3">
              <Link
                href={`/sign-in?next=${encodeURIComponent(returnPath)}`}
                className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Sign in
              </Link>
              <Link
                href={`/sign-up?next=${encodeURIComponent(returnPath)}`}
                className="flex-1 rounded-md border border-slate-300 px-3 py-2 text-center text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Create account
              </Link>
            </div>
          )}
        </div>
      </div>
    </main>
  );
}

export default function AcceptInvitePage() {
  return (
    <Suspense>
      <AcceptInviteClient />
    </Suspense>
  );
}
