/**
 * Empty by default: requests go to /api/... on this same origin and are
 * proxied to the API server by next.config.mjs. That keeps the browser
 * on one port — no CORS, no second firewall rule, and a phone on the
 * same WiFi works without configuration.
 *
 * Set NEXT_PUBLIC_API_URL only when the API lives on a different host
 * and you want the browser to call it directly. Trailing whitespace is
 * stripped because `set VAR=value && cmd` on Windows includes the space.
 */
export const API_BASE = (process.env.NEXT_PUBLIC_API_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

export function getToken(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem("token");
}

export function setToken(t: string | null) {
  if (typeof window === "undefined") return;
  if (t) localStorage.setItem("token", t);
  else localStorage.removeItem("token");
}

export interface ApiError extends Error {
  code?: string;
  fields?: Record<string, string>;
  details?: unknown;
}

/**
 * Access tokens last 15 minutes. Rather than dumping someone back at the
 * login screen mid-task, a 401 triggers one silent refresh using the
 * httpOnly cookie and the original request is retried. Only when that
 * fails is the session actually over. Concurrent 401s share a single
 * refresh so a page with several requests in flight does not fire off
 * one refresh each and invalidate its own new token by rotation.
 */
let refreshing: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (!refreshing) {
    refreshing = fetch(`${API_BASE}/api/v1/auth/refresh`, {
      method: "POST",
      credentials: "include",
    })
      .then(async (r) => {
        if (!r.ok) return false;
        const d = await r.json().catch(() => ({}));
        if (d.accessToken) {
          setToken(d.accessToken);
          return true;
        }
        return false;
      })
      .catch(() => false)
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

function endSession() {
  setToken(null);
  if (typeof window !== "undefined" && !window.location.pathname.startsWith("/login")) {
    window.location.href = "/login";
  }
}

async function send(path: string, init: RequestInit): Promise<Response> {
  const t = getToken();
  return fetch(`${API_BASE}/api/v1${path}`, {
    ...init,
    credentials: "include",
    headers: {
      ...(init.body instanceof Blob ? {} : { "Content-Type": "application/json" }),
      ...(init.headers ?? {}),
      ...(t ? { Authorization: `Bearer ${t}` } : {}),
    },
  });
}

/** Turn server and network errors into wording a site owner understands. */
function friendlyMessage(status: number, code: string | undefined, message: string | undefined): string {
  if (status >= 500 || code === "INTERNAL") return "Something went wrong. Please try again.";
  // form-shape errors are generic; a rule the server explains in words is shown as it is
  if (code === "VALIDATION" && (!message || message === "Invalid input")) return "Please check the details you entered.";
  if (code === "FORBIDDEN" && /insufficient role/i.test(message ?? ""))
    return "You don't have permission to do this.";
  if (code === "UNAUTHORIZED") return "Your session has ended. Please sign in again.";
  return (message ?? "Something went wrong. Please try again.").replace(/\s*\(FR-[^)]*\)/g, "");
}

export async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  let res: Response;
  try {
    res = await send(path, init);
  } catch {
    throw new Error("Can't reach the server. Please check your connection and try again.");
  }

  if (res.status === 401 && !path.startsWith("/auth/")) {
    if (await refreshSession()) {
      res = await send(path, init);
    } else {
      endSession();
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(friendlyMessage(res.status, data.code, data.message)) as ApiError;
    err.code = data.code;
    err.fields = data.fields;
    err.details = data.details;
    throw err;
  }
  return data as T;
}

export const inr = (n: number) =>
  "₹" + Math.round(n).toLocaleString("en-IN");

export const inrShort = (n: number) => {
  if (Math.abs(n) >= 1e7) return "₹" + (n / 1e7).toFixed(2) + " Cr";
  if (Math.abs(n) >= 1e5) return "₹" + (n / 1e5).toFixed(1) + " L";
  return inr(n);
};

/** Fetch a protected file (a photo) and return a local URL an <img> can show. */
export async function apiFileUrl(path: string): Promise<string> {
  let res = await send(path, {});
  if (res.status === 401 && (await refreshSession())) res = await send(path, {});
  if (!res.ok) throw new Error("Photo could not be loaded.");
  return URL.createObjectURL(await res.blob());
}
