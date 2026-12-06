import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";

// The web app and this API run on different ports, so every browser
// request is cross-origin. Without these headers the UI fails with
// "Failed to fetch" while curl keeps working — which is exactly how
// this went unnoticed once already.
let server: Server;
let base = "";

beforeAll(async () => {
  process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
  await new Promise<void>((resolve) => {
    server = createApp().listen(0, () => {
      const addr = server.address();
      base = `http://127.0.0.1:${typeof addr === "object" && addr ? addr.port : 0}`;
      resolve();
    });
  });
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("CORS", () => {
  it("answers the browser preflight with the methods and headers the UI needs", async () => {
    const res = await fetch(`${base}/api/v1/auth/login`, {
      method: "OPTIONS",
      headers: {
        Origin: "http://localhost:3000",
        "Access-Control-Request-Method": "POST",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("access-control-allow-origin")).toBe("http://localhost:3000");
    expect(res.headers.get("access-control-allow-credentials")).toBe("true");
    expect(res.headers.get("access-control-allow-headers")).toContain("Idempotency-Key");
  });

  it("allows a phone on the same WiFi", async () => {
    const res = await fetch(`${base}/api/v1/health`, {
      headers: { Origin: "http://192.168.1.4:3000" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBe("http://192.168.1.4:3000");
  });

  it("refuses an origin that is not ours", async () => {
    const res = await fetch(`${base}/api/v1/health`, {
      headers: { Origin: "https://evil.example.com" },
    });
    expect(res.headers.get("access-control-allow-origin")).toBeNull();
  });

  it("still serves ordinary same-origin requests", async () => {
    const res = await fetch(`${base}/api/v1/health`);
    expect(res.status).toBe(200);
    expect((await res.json()).ok).toBe(true);
  });
});
