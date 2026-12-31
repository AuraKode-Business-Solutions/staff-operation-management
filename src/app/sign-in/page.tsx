"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { AuthShell } from "@/components/auth-shell";
import { authClient } from "@/lib/auth-client";

function sanitizeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/employees";
  }
  return next;
}

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { error: authError } = await authClient.signIn.email({
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) {
        setError(authError.message ?? "Invalid email or password.");
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Unable to sign in right now.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Welcome back"
      title="Sign in"
      subtitle="Use your work email and password to open your team workspace."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label
            htmlFor="signin-email"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Email
          </label>
          <input
            id="signin-email"
            type="email"
            required
            autoComplete="email"
            placeholder="you@company.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="signin-password"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Password
          </label>
          <input
            id="signin-password"
            type="password"
            required
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        {error && (
          <div
            role="alert"
            className="rounded-[8px] border border-[var(--err-border)] bg-[var(--err-bg)] px-3.5 py-2.5 text-sm text-[var(--err-text)]"
          >
            {error}
          </div>
        )}

        <button
          type="submit"
          disabled={submitting}
          className="h-[42px] w-full rounded-[8px] bg-[var(--accent)] px-4 text-sm font-semibold text-white hover:bg-[var(--accent-hover)] shadow-[0_4px_12px_-4px_rgba(79,70,229,0.5)] disabled:opacity-60 transition-colors"
        >
          {submitting ? "Signing in..." : "Sign in"}
        </button>
      </form>

      <p className="mt-5 text-center text-sm text-[var(--text-secondary)]">
        Need an account?{" "}
        <Link
          href={
            nextPath !== "/employees"
              ? `/sign-up?next=${encodeURIComponent(nextPath)}`
              : "/sign-up"
          }
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          Create account
        </Link>
      </p>
    </AuthShell>
  );
}

export default function SignInPage() {
  return (
    <Suspense>
      <SignInForm />
    </Suspense>
  );
}
