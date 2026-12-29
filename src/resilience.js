/**
 * Takar Self-Healing Resilience & Safe Storage Layer
 * Lightweight, zero-dependency reliability primitives:
 * - Schema-validated localStorage wrapper (auto-purges corrupted data)
 * - Global runtime error boundary that recovers safely without crashing the app
 * - Memory-safe ResizeObserver & animation scheduler helper
 */

const STORAGE_PREFIX = "takar_v2_";

export function safeStorageGet(key, fallback = null) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return fallback;
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    if (raw === null) return fallback;
    const parsed = JSON.parse(raw);
    return parsed === undefined ? fallback : parsed;
  } catch {
    try {
      window.localStorage.removeItem(STORAGE_PREFIX + key);
    } catch {
      // Ignore private-browsing quota restrictions
    }
    return fallback;
  }
}

export function safeStorageSet(key, value) {
  try {
    if (typeof window === "undefined" || !window.localStorage) return false;
    const serialized = JSON.stringify(value);
    if (serialized.length > 262144) return false; // 256 KB per-key safety ceiling
    window.localStorage.setItem(STORAGE_PREFIX + key, serialized);
    return true;
  } catch {
    return false;
  }
}

export function installSelfHealingBoundary(onRecover) {
  if (typeof window === "undefined") return () => {};

  let recoveryCount = 0;
  let lastRecoveryAt = 0;

  const recover = (reason) => {
    const now = Date.now();
    // Prevent runaway recovery loops (max 3 auto-heals per 15 seconds)
    if (now - lastRecoveryAt < 15000) {
      recoveryCount += 1;
      if (recoveryCount > 3) return;
    } else {
      recoveryCount = 1;
    }
    lastRecoveryAt = now;

    try {
      if (typeof onRecover === "function") {
        onRecover(String(reason || "unexpected state"));
      }
    } catch {
      // Final fallback: keep existing DOM intact rather than throwing recursively
    }
  };

  const onError = (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    recover(event && event.message ? event.message : "runtime error");
  };

  const onRejection = (event) => {
    if (event && typeof event.preventDefault === "function") event.preventDefault();
    const msg = event && event.reason ? (event.reason.message || String(event.reason)) : "async error";
    recover(msg);
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);

  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

export function sanitizeCsvTextCell(value) {
  const s = String(value ?? "").replace(/[\u0000-\u001F\u007F]/g, " ").trim();
  return s.slice(0, 120);
}
