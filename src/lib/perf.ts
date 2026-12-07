/**
 * Lightweight development-only duration timer for key server operations.
 * Never logs PII, tenant IDs, parameters, or secrets, and compiles away to a
 * near-zero passthrough in production builds.
 */
export async function withDevTiming<T>(label: string, fn: () => Promise<T>): Promise<T> {
  if (process.env.NODE_ENV !== "development") {
    return fn();
  }
  const start = performance.now();
  try {
    return await fn();
  } finally {
    const ms = (performance.now() - start).toFixed(1);
    console.debug(`[perf] ${label}: ${ms}ms`);
  }
}

export function createDevTimer(label: string) {
  const start = process.env.NODE_ENV === "development" ? performance.now() : 0;
  return {
    header(): Record<string, string> {
      if (process.env.NODE_ENV !== "development") return {};
      const ms = (performance.now() - start).toFixed(1);
      return { "Server-Timing": `${label};dur=${ms}` };
    },
    log() {
      if (process.env.NODE_ENV !== "development") return;
      const ms = (performance.now() - start).toFixed(1);
      console.debug(`[perf] ${label}: ${ms}ms`);
    },
  };
}
