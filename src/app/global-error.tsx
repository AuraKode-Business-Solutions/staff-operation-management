"use client";

import "./globals.css";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        className="min-h-screen bg-[var(--surface-subtle)] antialiased"
        style={{
          fontFamily:
            'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
          backgroundColor: "#f8fafc",
          color: "#0f172a",
          margin: 0,
        }}
      >
        <main
          className="mx-auto flex min-h-screen max-w-lg flex-col justify-center px-4 py-12"
          style={{
            maxWidth: "32rem",
            margin: "0 auto",
            padding: "3rem 1rem",
          }}
        >
          <div
            className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
            style={{
              backgroundColor: "#ffffff",
              border: "1px solid #e2e8f0",
              borderRadius: "0.5rem",
              padding: "1.5rem",
            }}
          >
            <h1
              className="text-xl font-semibold text-slate-900"
              style={{ fontSize: "1.25rem", fontWeight: 600, margin: 0 }}
            >
              Something went wrong
            </h1>
            <p
              className="mt-2 text-sm text-slate-600"
              style={{ fontSize: "0.875rem", color: "#475569" }}
            >
              The app ran into an unexpected error. Try reloading the page to
              continue.
            </p>
            {error.digest && (
              <p className="mt-2 font-mono text-xs text-slate-400">
                Reference: {error.digest}
              </p>
            )}
            <div className="mt-6 flex flex-wrap gap-3" style={{ marginTop: "1.5rem", display: "flex", gap: "0.75rem" }}>
              <button
                type="button"
                onClick={() => reset()}
                className="rounded-md bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white hover:bg-[var(--accent-hover)]"
                style={{
                  backgroundColor: "#0f766e",
                  color: "#ffffff",
                  border: "none",
                  borderRadius: "0.375rem",
                  padding: "0.5rem 1rem",
                  cursor: "pointer",
                }}
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.assign("/employees")}
                className="rounded-md border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                style={{
                  backgroundColor: "#ffffff",
                  color: "#334155",
                  border: "1px solid #cbd5e1",
                  borderRadius: "0.375rem",
                  padding: "0.5rem 1rem",
                  cursor: "pointer",
                }}
              >
                Reload app
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
