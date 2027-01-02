"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState, type FormEvent } from "react";
import { AuthShell } from "@/components/auth-shell";
import { authClient } from "@/lib/auth-client";

function sanitizeNextPath(next: string | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) {
    return "/onboarding";
  }
  return next;
}

function SignUpForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const nextPath = sanitizeNextPath(searchParams.get("next"));
  const [name, setName] = useState("");
  const [email, setEmail] = useState(searchParams.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const { error: authError } = await authClient.signUp.email({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        password,
      });
      if (authError) {
        setError(authError.message ?? "Could not create account.");
        return;
      }
      router.push(nextPath);
      router.refresh();
    } catch {
      setError("Unable to create account right now.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AuthShell
      eyebrow="Get started"
      title="Create account"
      subtitle="Create your account to set up a business or accept a team invitation."
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div>
          <label
            htmlFor="signup-name"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Full name
          </label>
          <input
            id="signup-name"
            type="text"
            required
            autoComplete="name"
            placeholder="e.g. Asha Kulkarni"
            value={name}
            onChange={(e) => setName(e.target.value)}
            className="mt-1.5 w-full rounded-[8px] border border-[var(--border-strong)] bg-white px-3.5 py-2.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="signup-email"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Email
          </label>
          <input
            id="signup-email"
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
            htmlFor="signup-password"
            className="block text-xs font-semibold text-[var(--text-secondary)]"
          >
            Password (min 8 characters)
          </label>
          <input
            id="signup-password"
            type="password"
            required
            minLength={8}
            autoComplete="new-password"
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
          {submitting ? "Creating account..." : "Create account"}
        </button>
      </form>

      <p className="mt-5 text-center text-sm text-[var(--text-secondary)]">
        Already have an account?{" "}
        <Link
          href={
            nextPath !== "/onboarding"
              ? `/sign-in?next=${encodeURIComponent(nextPath)}`
              : "/sign-in"
          }
          className="font-semibold text-[var(--accent)] hover:underline"
        >
          Sign in
        </Link>
      </p>
    </AuthShell>
  );
}

export default function SignUpPage() {
  return (
    <Suspense>
      <SignUpForm />
    </Suspense>
  );
}
