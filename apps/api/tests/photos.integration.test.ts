import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import { createApp } from "../src/app.js";
import { closePool } from "@erp/db";

const hasDb = !!process.env.DATABASE_URL;
const d = describe.skipIf(!hasDb);

let server: Server;
let base = "";
let token = "";
let projectId = "";

const api = (path: string, init: RequestInit = {}) =>
  fetch(`${base}/api/v1${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(init.headers ?? {}),
    },
  });

const uploadPhoto = async (mimeType = "image/jpeg") =>
  (await (await api("/documents", {
    method: "POST",
    body: JSON.stringify({
      entityType: "PROJECT", entityId: projectId,
      fileName: "site.jpg", mimeType, sizeBytes: 204800,
    }),
  })).json()).id as string;

d("photo evidence", () => {
  beforeAll(async () => {
    process.env.JWT_SECRET = "test-secret-that-is-at-least-32-chars-long!!";
    await new Promise<void>((r) => {
      server = createApp().listen(0, () => {
        const a = server.address();
        base = `http://127.0.0.1:${typeof a === "object" && a ? a.port : 0}`;
        r();
      });
    });
    const reg = await (await fetch(`${base}/api/v1/auth/register-org`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        orgName: "Photo Test Co", name: "Priya Nair",
        email: `photo-${Date.now()}@t.in`, password: "correct horse battery",
      }),
    })).json();
    token = reg.accessToken;
    projectId = (await (await api("/projects", {
      method: "POST", body: JSON.stringify({ name: "Tower B", builtAreaSqFt: 42000 }),
    })).json()).id;
  });

  afterAll(async () => {
    await new Promise<void>((r) => server.close(() => r()));
    await closePool();
  });

  describe("clock-in", () => {
    it("refuses a clock-in with no selfie", async () => {
      const res = await api(`/projects/${projectId}/clock-in`, {
        method: "POST", body: JSON.stringify({ lat: 18.52, lng: 73.85 }),
      });
      expect(res.status).toBe(400);
      const body = await res.json();
      expect(body.code).toBe("VALIDATION");
      expect(body.fields.photoDocId).toBeTruthy();
    });

    it("refuses a document that is not an image", async () => {
      const pdf = await uploadPhoto("application/pdf");
      const res = await api(`/projects/${projectId}/clock-in`, {
        method: "POST", body: JSON.stringify({ photoDocId: pdf }),
      });
      expect(res.status).toBe(400);
      expect((await res.json()).message).toContain("not an image");
    });

    it("refuses a photo id that does not exist", async () => {
      const res = await api(`/projects/${projectId}/clock-in`, {
        method: "POST", body: JSON.stringify({ photoDocId: "no-such-doc" }),
      });
      expect(res.status).toBe(400);
    });

    it("accepts a clock-in with a selfie and binds the photo to the entry", async () => {
      const photo = await uploadPhoto();
      const res = await api(`/projects/${projectId}/clock-in`, {
        method: "POST", body: JSON.stringify({ photoDocId: photo, lat: 18.52, lng: 73.85 }),
      });
      expect(res.status).toBe(201);
      const entry = await res.json();
      expect(entry.photoAttached).toBe(true);

      // clocking out without a photo is allowed by design
      const out = await api(`/time-entries/${entry.id}/clock-out`, {
        method: "POST", body: JSON.stringify({ lat: 18.52, lng: 73.85 }),
      });
      expect(out.status).toBe(200);
    });
  });

  describe("work completion", () => {
    it("lets an office task finish with no photo", async () => {
      const task = await (await api(`/projects/${projectId}/tasks`, {
        method: "POST",
        body: JSON.stringify({ title: "Call vendor for rates", durationDays: 1 }),
      })).json();
      expect(task.requiresPhoto).toBe(false);
      const res = await api(`/tasks/${task.id}/progress`, {
        method: "PATCH", body: JSON.stringify({ progressPct: 100 }),
      });
      expect(res.status).toBe(200);
      expect((await res.json()).status).toBe("DONE");
    });

    it("blocks a flagged field task from completing without proof of work", async () => {
      const task = await (await api(`/projects/${projectId}/tasks`, {
        method: "POST",
        body: JSON.stringify({
          title: "L9 slab shuttering", durationDays: 5, requiresPhoto: true,
        }),
      })).json();
      expect(task.requiresPhoto).toBe(true);

      // partial progress is fine without a photo
      const half = await api(`/tasks/${task.id}/progress`, {
        method: "PATCH", body: JSON.stringify({ progressPct: 60 }),
      });
      expect(half.status).toBe(200);

      const done = await api(`/tasks/${task.id}/progress`, {
        method: "PATCH", body: JSON.stringify({ progressPct: 100 }),
      });
      expect(done.status).toBe(400);
      expect((await done.json()).fields.completionPhotoDocId).toBeTruthy();

      const photo = await uploadPhoto();
      const ok = await api(`/tasks/${task.id}/progress`, {
        method: "PATCH",
        body: JSON.stringify({ progressPct: 100, completionPhotoDocId: photo }),
      });
      expect(ok.status).toBe(200);
      const body = await ok.json();
      expect(body.status).toBe("DONE");
      expect(body.completionPhotoDocId).toBe(photo);
    });

    it("shows the photo on the schedule so the UI can render a thumbnail", async () => {
      const sched = await (await api(`/projects/${projectId}/schedule`)).json();
      const withPhoto = sched.tasks.find(
        (t: { completionPhotoDocId: string | null }) => t.completionPhotoDocId);
      expect(withPhoto).toBeTruthy();
      expect(withPhoto.requiresPhoto).toBe(true);
    });
  });
});
