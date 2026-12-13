/**
 * Day-to-day site work: photos, the workers register and daily attendance.
 *
 * Everyone works only on their own sites (guardProjectParam / assertEntityAccess).
 * Wages are money, so — like every other price — Site Engineers never see them.
 */
import express, { Router } from "express";
import {
  AppError, AttendanceSaveSchema, WorkerSchema, WorkerUpdateSchema, daysBetween, indiaToday, r2, seesPrices,
} from "@erp/shared";
import { newId, withTenant } from "@erp/db";
import { requireAuth } from "../middleware/auth.js";
import { assertEntityAccess, guardProjectParam, scopeFor } from "../lib/access.js";

export const siteRouter = Router();
siteRouter.use(requireAuth);
siteRouter.param("projectId", guardProjectParam);

/* ---------- photos ---------- */

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const PHOTO_OF = ["TASK", "EXPENSE", "DAILY_LOG"] as const;
const MAX_PHOTO = 5 * 1024 * 1024;

/**
 * POST /documents/upload?entityType=TASK&entityId=…&fileName=…
 * Body: the image bytes, Content-Type image/jpeg|png|webp. The web app shrinks
 * photos before sending, so 5 MB is only a backstop.
 */
siteRouter.post(
  "/documents/upload",
  express.raw({ type: PHOTO_TYPES, limit: MAX_PHOTO }),
  async (req, res, next) => {
    try {
      const entityType = String(req.query.entityType ?? "");
      const entityId = String(req.query.entityId ?? "");
      const fileName = String(req.query.fileName ?? "photo.jpg").slice(0, 200);
      const mime = String(req.headers["content-type"] ?? "").split(";")[0];
      if (!(PHOTO_OF as readonly string[]).includes(entityType) || !entityId)
        throw new AppError(400, "VALIDATION", "Say what the photo is of");
      if (!PHOTO_TYPES.includes(mime) || !Buffer.isBuffer(req.body) || req.body.length === 0)
        throw new AppError(400, "VALIDATION", "Please choose a photo (JPEG, PNG or WebP)");
      const { orgId, userId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        await assertEntityAccess(c, req.auth!, entityType, entityId);
        const id = newId();
        await c.query(
          `INSERT INTO documents (id, org_id, uploaded_by_id, entity_type, entity_id, file_name, mime_type,
                                  size_bytes, storage_key, content)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
          [id, orgId, userId, entityType, entityId, fileName, mime, req.body.length, `db/${id}`, req.body],
        );
        // a bill photo is attached to its expense straight away
        if (entityType === "EXPENSE") {
          await c.query("UPDATE expenses SET receipt_doc_id = $2 WHERE id = $1", [entityId, id]);
        }
        return { id, sizeBytes: req.body.length };
      });
      res.status(201).json(out);
    } catch (err) {
      if ((err as { type?: string }).type === "entity.too.large")
        return next(new AppError(400, "VALIDATION", "That photo is too large (5 MB at most)"));
      next(err);
    }
  },
);

/** GET /documents/:id/content — the photo itself, for anyone who may see its record. */
siteRouter.get("/documents/:id/content", async (req, res, next) => {
  try {
    const doc = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `SELECT entity_type AS "entityType", entity_id AS "entityId", mime_type AS "mimeType", content
           FROM documents WHERE id = $1`, [req.params.id]);
      const d = r.rows[0];
      if (!d?.content) throw new AppError(404, "NOT_FOUND", "Photo not found");
      await assertEntityAccess(c, req.auth!, d.entityType, d.entityId, "Photo not found");
      return d;
    });
    res.setHeader("Content-Type", doc.mimeType);
    res.setHeader("Cache-Control", "private, max-age=86400");
    res.send(doc.content);
  } catch (err) { next(err); }
});

/* ---------- workers register ---------- */

const workerCols = `id, name, trade, contractor, phone, active, daily_wage AS "dailyWage"`;
const showWorker = (prices: boolean) => ({ dailyWage, ...w }: Record<string, unknown>) =>
  prices ? { ...w, dailyWage: dailyWage == null ? null : Number(dailyWage) } : w;

siteRouter.get("/projects/:projectId/workers", async (req, res, next) => {
  try {
    const items = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(
        `SELECT ${workerCols} FROM workers
          WHERE project_id = $1 AND ($2 OR active) ORDER BY active DESC, trade, name`,
        [req.params.projectId, req.query.all === "1"])).rows);
    res.json({ items: items.map(showWorker(seesPrices(req.auth!.role))) });
  } catch (err) { next(err); }
});

siteRouter.post("/projects/:projectId/workers", async (req, res, next) => {
  try {
    const input = WorkerSchema.parse(req.body);
    const prices = seesPrices(req.auth!.role);
    const w = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(
        `INSERT INTO workers (id, org_id, project_id, name, trade, contractor, phone, daily_wage)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING ${workerCols}`,
        [newId(), req.auth!.orgId, req.params.projectId, input.name.trim(), input.trade.trim(),
         input.contractor?.trim() || null, input.phone?.trim() || null,
         prices ? input.dailyWage ?? null : null], // engineers cannot set pay
      )).rows[0]);
    res.status(201).json(showWorker(prices)(w));
  } catch (err) { next(err); }
});

siteRouter.patch("/workers/:id", async (req, res, next) => {
  try {
    const input = WorkerUpdateSchema.parse(req.body);
    const prices = seesPrices(req.auth!.role);
    if (!prices && input.dailyWage !== undefined)
      throw new AppError(403, "FORBIDDEN", "Only a Project Manager or the Owner sets wages");
    const w = await withTenant(req.auth!.orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "WORKER", req.params.id, "Worker not found");
      return (await c.query(
        `UPDATE workers SET name = COALESCE($2, name), trade = COALESCE($3, trade),
                contractor = CASE WHEN $4::boolean THEN $5 ELSE contractor END,
                phone = CASE WHEN $6::boolean THEN $7 ELSE phone END,
                daily_wage = CASE WHEN $8::boolean THEN $9::numeric ELSE daily_wage END,
                active = COALESCE($10, active)
          WHERE id = $1 RETURNING ${workerCols}`,
        [req.params.id, input.name?.trim() ?? null, input.trade?.trim() ?? null,
         input.contractor !== undefined, input.contractor?.trim() || null,
         input.phone !== undefined, input.phone?.trim() || null,
         input.dailyWage !== undefined, input.dailyWage ?? null, input.active ?? null],
      )).rows[0];
    });
    res.json(showWorker(prices)(w));
  } catch (err) { next(err); }
});

/* ---------- daily attendance ---------- */

/** GET /projects/:projectId/attendance?date=YYYY-MM-DD — the register for one day. */
siteRouter.get("/projects/:projectId/attendance", async (req, res, next) => {
  try {
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(req.query.date)) ? String(req.query.date) : indiaToday();
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const r = await c.query(
        `SELECT w.id, w.name, w.trade, w.contractor, a.status, a.overtime_hours AS "overtimeHours",
                u.name AS "markedBy"
           FROM workers w
           LEFT JOIN attendance a ON a.worker_id = w.id AND a.att_date = $2::date
           LEFT JOIN users u ON u.id = a.marked_by_id
          WHERE w.project_id = $1 AND (w.active OR a.id IS NOT NULL)
          ORDER BY w.trade, w.name`,
        [req.params.projectId, day]);
      return r.rows.map((x) => ({ ...x, overtimeHours: x.overtimeHours == null ? 0 : Number(x.overtimeHours) }));
    });
    const count = (s: string) => out.filter((w) => w.status === s).length;
    res.json({
      date: day, workers: out,
      marked: out.some((w) => w.status),
      present: count("P"), half: count("H"), absent: count("A"),
      markedBy: out.find((w) => w.markedBy)?.markedBy ?? null,
    });
  } catch (err) { next(err); }
});

/**
 * PUT /projects/:projectId/attendance — save the day's register (re-saving corrects it).
 * Engineers may mark today and yesterday; managers can correct the last 60 days.
 */
siteRouter.put("/projects/:projectId/attendance", async (req, res, next) => {
  try {
    const input = AttendanceSaveSchema.parse(req.body);
    const { orgId, userId, role } = req.auth!;
    const age = daysBetween(input.date, indiaToday());
    if (age < 0) throw new AppError(400, "VALIDATION", "Attendance cannot be marked for a future day");
    const window = role === "SITE_ENGINEER" ? 1 : 60;
    if (age > window)
      throw new AppError(403, "FORBIDDEN", role === "SITE_ENGINEER"
        ? "You can mark attendance for today and yesterday only — ask your Project Manager to correct older days"
        : "Attendance older than 60 days cannot be changed");
    const saved = await withTenant(orgId, async (c) => {
      const ids = input.marks.map((m) => m.workerId);
      const ok = await c.query(
        `SELECT id FROM workers WHERE project_id = $1 AND id = ANY($2)`, [req.params.projectId, ids]);
      if (ok.rowCount !== new Set(ids).size)
        throw new AppError(400, "VALIDATION", "Some of these workers are not on this site");
      for (const m of input.marks) {
        await c.query(
          `INSERT INTO attendance (id, org_id, project_id, worker_id, att_date, status, overtime_hours, marked_by_id)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
           ON CONFLICT (worker_id, att_date) DO UPDATE
             SET status = EXCLUDED.status, overtime_hours = EXCLUDED.overtime_hours,
                 marked_by_id = EXCLUDED.marked_by_id, marked_at = now()`,
          [newId(), orgId, req.params.projectId, m.workerId, input.date, m.status,
           m.status === "A" ? 0 : m.overtimeHours, userId]);
      }
      return input.marks.length;
    });
    res.json({ date: input.date, saved });
  } catch (err) { next(err); }
});

/** GET /projects/:projectId/attendance/summary?days=30 — the month at a glance. */
siteRouter.get("/projects/:projectId/attendance/summary", async (req, res, next) => {
  try {
    const days = Math.min(60, Math.max(7, Number(req.query.days) || 30));
    const to = indiaToday();
    const dates = Array.from({ length: days }, (_, i) => {
      const d = new Date(Date.parse(to + "T00:00:00Z") - (days - 1 - i) * 86400000);
      return d.toISOString().slice(0, 10);
    });
    const from = dates[0];
    const prices = seesPrices(req.auth!.role);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      const workers = (await c.query(
        `SELECT w.id, w.name, w.trade, w.contractor, w.active, w.daily_wage AS "dailyWage"
           FROM workers w
          WHERE w.project_id = $1
            AND (w.active OR EXISTS (SELECT 1 FROM attendance a WHERE a.worker_id = w.id AND a.att_date >= $2::date))
          ORDER BY w.trade, w.name`, [req.params.projectId, from])).rows;
      const marks = (await c.query(
        `SELECT worker_id AS "workerId", to_char(att_date, 'YYYY-MM-DD') AS d, status, overtime_hours AS ot
           FROM attendance WHERE project_id = $1 AND att_date BETWEEN $2::date AND $3::date`,
        [req.params.projectId, from, to])).rows;
      return { workers, marks };
    });

    let totalManDays = 0, totalWages = 0;
    const rows = out.workers.map((w) => {
      const mine = out.marks.filter((m) => m.workerId === w.id);
      const byDay: Record<string, string> = {};
      let present = 0, half = 0, absent = 0, ot = 0;
      for (const m of mine) {
        byDay[m.d] = m.status;
        if (m.status === "P") present++; else if (m.status === "H") half++; else absent++;
        ot += Number(m.ot);
      }
      const manDays = present + half / 2;
      const wage = w.dailyWage == null ? null : Number(w.dailyWage);
      const pay = wage == null ? null : r2(manDays * wage + ot * (wage / 8));
      totalManDays += manDays;
      if (pay) totalWages += pay;
      return {
        id: w.id, name: w.name, trade: w.trade, contractor: w.contractor, active: w.active,
        marks: byDay, present, half, absent, overtimeHours: ot, manDays,
        ...(prices ? { dailyWage: wage, wages: pay } : {}),
      };
    });
    const daily = dates.map((d) => {
      const day = out.marks.filter((m) => m.d === d);
      return {
        date: d, marked: day.length > 0,
        present: day.filter((m) => m.status === "P").length,
        half: day.filter((m) => m.status === "H").length,
        absent: day.filter((m) => m.status === "A").length,
      };
    });
    res.json({
      from, to, dates, workers: rows, daily,
      totals: {
        manDays: totalManDays, daysMarked: daily.filter((d) => d.marked).length,
        ...(prices ? { wages: r2(totalWages) } : {}),
      },
    });
  } catch (err) { next(err); }
});

/** GET /attendance/today — headcount on each of your sites today (Owner / PM dashboard). */
siteRouter.get("/attendance/today", async (req, res, next) => {
  try {
    const day = indiaToday();
    const items = await withTenant(req.auth!.orgId, async (c) => {
      const scope = await scopeFor(c, req.auth!);
      return (await c.query(
        `SELECT p.id AS "projectId", p.name,
                (SELECT count(*) FROM workers w WHERE w.project_id = p.id AND w.active)::int AS workers,
                count(a.id) FILTER (WHERE a.status = 'P')::int AS present,
                count(a.id) FILTER (WHERE a.status = 'H')::int AS half,
                count(a.id) FILTER (WHERE a.status = 'A')::int AS absent,
                count(a.id)::int AS marked
           FROM projects p
           LEFT JOIN attendance a ON a.project_id = p.id AND a.att_date = $1::date
          WHERE $2::text[] IS NULL OR p.id = ANY($2)
          GROUP BY p.id ORDER BY p.code`, [day, scope])).rows;
    });
    res.json({ date: day, items });
  } catch (err) { next(err); }
});
