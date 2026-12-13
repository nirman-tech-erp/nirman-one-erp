import { Router } from "express";
import {
  AppError,
  ClockInSchema,
  ClockOutSchema,
  DailyLogSchema,
  DailyLogUpdateSchema,
  seesPrices,
  DocumentCreateSchema,
  InspectionCreateSchema,
  InspectionResultSchema,
  SiteSchema,
  SyncBatchSchema,
  geofenceCheck,
} from "@erp/shared";
import { newId, withTenant } from "@erp/db";
import type pg from "pg";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { assertEntityAccess, assertProjectAccess, guardProjectParam } from "../lib/access.js";

export const fieldRouter = Router();
fieldRouter.use(requireAuth);
fieldRouter.param("projectId", guardProjectParam);

async function assertProject(c: pg.PoolClient, projectId: string) {
  const r = await c.query("SELECT id FROM projects WHERE id = $1", [projectId]);
  if (!r.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");
}

async function projectGeofence(c: pg.PoolClient, projectId: string) {
  const r = await c.query(
    `SELECT geofence_lat AS lat, geofence_lng AS lng, geofence_radius_m AS "radiusM"
       FROM sites WHERE project_id = $1 AND geofence_lat IS NOT NULL LIMIT 1`,
    [projectId],
  );
  const row = r.rows[0];
  return row
    ? { lat: Number(row.lat), lng: Number(row.lng), radiusM: Number(row.radiusM) }
    : { lat: null, lng: null, radiusM: null };
}


/**
 * Photos are uploaded before the row they prove exists (a worker takes the
 * selfie, then clocks in), so the document is created unattached and bound
 * here. RLS guarantees the document belongs to this tenant; we additionally
 * require it to actually be an image.
 */
async function bindPhoto(
  c: pg.PoolClient,
  docId: string,
  entityType: string,
  entityId: string,
  field: string,
) {
  const doc = await c.query(
    `SELECT mime_type AS "mimeType" FROM documents WHERE id = $1`, [docId]);
  if (!doc.rowCount) {
    throw new AppError(400, "VALIDATION", "Photo not found — upload it first", {
      [field]: "Upload the photo, then send the id returned by /documents",
    });
  }
  if (!String(doc.rows[0].mimeType).startsWith("image/")) {
    throw new AppError(400, "VALIDATION", "That file is not an image", {
      [field]: "A photo is required",
    });
  }
  await c.query(
    "UPDATE documents SET entity_type = $2, entity_id = $3 WHERE id = $1",
    [docId, entityType, entityId],
  );
}

/* ---------- sites ---------- */

fieldRouter.post(
  "/projects/:projectId/sites",
  requireRole("OWNER_ADMIN"),
  async (req, res, next) => {
    try {
      const input = SiteSchema.parse(req.body);
      const { orgId } = req.auth!;
      const site = await withTenant(orgId, async (c) => {
        await assertProject(c, req.params.projectId);
        const r = await c.query(
          `INSERT INTO sites (id, org_id, name, project_id, geofence_lat, geofence_lng, geofence_radius_m)
           VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, name`,
          [newId(), orgId, input.name, req.params.projectId,
           input.geofenceLat ?? null, input.geofenceLng ?? null, input.geofenceRadiusM ?? null],
        );
        return r.rows[0];
      });
      res.status(201).json(site);
    } catch (err) { next(err); }
  },
);

fieldRouter.get("/projects/:projectId/sites", async (req, res, next) => {
  try {
    const items = await withTenant(req.auth!.orgId, async (c) =>
      (await c.query(`SELECT id, name FROM sites WHERE project_id = $1 ORDER BY name`,
        [req.params.projectId])).rows);
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- daily logs (FR-PRJ-03, offline-capable) ---------- */

fieldRouter.post("/projects/:projectId/daily-logs", async (req, res, next) => {
  try {
    const input = DailyLogSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const row = await withTenant(orgId, async (c) => {
      await assertProject(c, req.params.projectId);
      const r = await c.query(
        `INSERT INTO daily_logs (id, org_id, project_id, author_id, log_date, notes, manpower_count, weather, client_ref, offline_synced)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,false)
         ON CONFLICT (client_ref) DO NOTHING
         RETURNING id`,
        [newId(), orgId, req.params.projectId, userId, input.logDate, input.notes,
         input.manpowerCount ?? null, input.weather ?? null, input.clientRef ?? null],
      );
      return r.rows[0] ?? { duplicate: true };
    });
    res.status(row.duplicate ? 200 : 201).json(row);
  } catch (err) { next(err); }
});

fieldRouter.get("/projects/:projectId/daily-logs", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const items = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `SELECT d.id, to_char(d.log_date, 'YYYY-MM-DD') AS "logDate", d.notes,
                d.manpower_count AS "manpowerCount", d.weather, d.author_id AS "authorId",
                u.name AS author, d.offline_synced AS "offlineSynced"
           FROM daily_logs d LEFT JOIN users u ON u.id = d.author_id
          WHERE d.project_id = $1 ORDER BY d.log_date DESC, d.id DESC LIMIT 50`,
        [req.params.projectId],
      );
      return r.rows;
    });
    res.json({ items });
  } catch (err) { next(err); }
});

/* ---------- clock-in / clock-out (FR-PRJ-04/05) ---------- */

fieldRouter.post("/projects/:projectId/clock-in", async (req, res, next) => {
  try {
    const input = ClockInSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const row = await withTenant(orgId, async (c) => {
      await assertProject(c, req.params.projectId);
      const fence = await projectGeofence(c, req.params.projectId);
      const ok = geofenceCheck(fence, input); // advisory flag, never a rejection
      const entryId = newId();
      const r = await c.query(
        `INSERT INTO time_entries (id, org_id, project_id, user_id, clock_in_at, in_lat, in_lng, geofence_ok, client_ref, in_photo_doc_id)
         VALUES ($1,$2,$3,$4,now(),$5,$6,$7,$8,$9)
         ON CONFLICT (client_ref) DO NOTHING
         RETURNING id, geofence_ok AS "geofenceOk"`,
        [entryId, orgId, req.params.projectId, userId,
         input.lat ?? null, input.lng ?? null, ok, input.clientRef ?? null, input.photoDocId],
      );
      if (!r.rowCount) return { duplicate: true };
      await bindPhoto(c, input.photoDocId, "TIME_ENTRY", entryId, "photoDocId");
      return { ...r.rows[0], photoAttached: true };
    });
    res.status(row.duplicate ? 200 : 201).json(row);
  } catch (err) { next(err); }
});

fieldRouter.post("/time-entries/:id/clock-out", async (req, res, next) => {
  try {
    const input = ClockOutSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const row = await withTenant(orgId, async (c) => {
      const r = await c.query(
        `UPDATE time_entries
            SET clock_out_at = now(), out_lat = $3, out_lng = $4,
                out_photo_doc_id = COALESCE($5, out_photo_doc_id)
          WHERE id = $1 AND user_id = $2 AND clock_out_at IS NULL
          RETURNING id, clock_out_at AS "clockOutAt"`,
        [req.params.id, userId, input.lat ?? null, input.lng ?? null,
         input.photoDocId ?? null],
      );
      if (r.rowCount && input.photoDocId) {
        await bindPhoto(c, input.photoDocId, "TIME_ENTRY", req.params.id, "photoDocId");
      }
      return r.rows[0];
    });
    if (!row) throw new AppError(404, "NOT_FOUND", "Open time entry not found");
    res.json(row);
  } catch (err) { next(err); }
});

/* ---------- inspections (FR-PRJ-06: photo evidence enforced) ---------- */

fieldRouter.post("/projects/:projectId/inspections", async (req, res, next) => {
  try {
    const input = InspectionCreateSchema.parse(req.body);
    const { orgId } = req.auth!;
    const created = await withTenant(orgId, async (c) => {
      await assertProject(c, req.params.projectId);
      const checklistId = newId();
      const ins = await c.query(
        `INSERT INTO inspection_checklists (id, org_id, project_id, milestone_id, title, client_ref)
         VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (client_ref) DO NOTHING RETURNING id`,
        [checklistId, orgId, req.params.projectId, input.milestoneId ?? null, input.title, input.clientRef ?? null],
      );
      if (!ins.rowCount) return { duplicate: true };
      for (const item of input.items) {
        await c.query(
          "INSERT INTO inspection_items (id, org_id, checklist_id, description) VALUES ($1,$2,$3,$4)",
          [newId(), orgId, checklistId, item.description],
        );
      }
      return { id: checklistId, items: input.items.length };
    });
    res.status(created.duplicate ? 200 : 201).json(created);
  } catch (err) { next(err); }
});

fieldRouter.patch("/inspection-items/:id/result", async (req, res, next) => {
  try {
    const input = InspectionResultSchema.parse(req.body); // photoDocId required by schema
    const { orgId, userId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "INSPECTION_ITEM", req.params.id, "Inspection item not found");
      const doc = await c.query(
        "SELECT 1 FROM documents WHERE id = $1 AND entity_type = 'INSPECTION_ITEM' AND entity_id = $2",
        [input.photoDocId, req.params.id],
      );
      if (!doc.rowCount) {
        throw new AppError(400, "VALIDATION", "Photo evidence required", {
          photoDocId: "Upload the photo and attach it to this item first",
        });
      }
      const upd = await c.query(
        `UPDATE inspection_items SET result = $2, photo_doc_id = $3, remark = $4
          WHERE id = $1 RETURNING checklist_id AS "checklistId"`,
        [req.params.id, input.result, input.photoDocId, input.remark ?? null],
      );
      if (!upd.rowCount) throw new AppError(404, "NOT_FOUND", "Inspection item not found");
      const checklistId = upd.rows[0].checklistId;
      const agg = await c.query(
        `SELECT count(*) FILTER (WHERE result = 'PENDING') AS pending,
                count(*) FILTER (WHERE result = 'FAIL')    AS failed
           FROM inspection_items WHERE checklist_id = $1`,
        [checklistId],
      );
      const { pending, failed } = agg.rows[0];
      const status = Number(pending) > 0 ? "PENDING" : Number(failed) > 0 ? "FAIL" : "PASS";
      await c.query(
        `UPDATE inspection_checklists
            SET status = $2,
                inspected_by_id = CASE WHEN $2 <> 'PENDING' THEN $3 ELSE inspected_by_id END,
                inspected_at    = CASE WHEN $2 <> 'PENDING' THEN now() ELSE inspected_at END
          WHERE id = $1`,
        [checklistId, status, userId],
      );
      return { checklistId, checklistStatus: status };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/* ---------- documents (dev storage driver; S3 presigned in infra phase) ---------- */

fieldRouter.post("/documents", async (req, res, next) => {
  try {
    const input = DocumentCreateSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const doc = await withTenant(orgId, async (c) => {
      // a photo can only be attached to something on one of your own sites
      await assertEntityAccess(c, req.auth!, input.entityType, input.entityId);
      const id = newId();
      const r = await c.query(
        `INSERT INTO documents (id, org_id, uploaded_by_id, entity_type, entity_id, file_name, mime_type, size_bytes, storage_key)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id, storage_key AS "storageKey"`,
        [id, orgId, userId, input.entityType, input.entityId, input.fileName,
         input.mimeType, input.sizeBytes, `dev/${orgId}/${id}/${input.fileName}`],
      );
      return r.rows[0];
    });
    res.status(201).json({ ...doc, uploadUrl: null, note: "S3 presigned upload lands with infra setup" });
  } catch (err) { next(err); }
});

/* ---------- offline sync replay (FR-PRJ-08, D4) ---------- */

fieldRouter.post("/sync/batch", async (req, res, next) => {
  try {
    const input = SyncBatchSchema.parse(req.body);
    const { orgId, userId } = req.auth!;
    const results = await withTenant(orgId, async (c) => {
      await assertProjectAccess(c, req.auth!, input.projectId);
      const fence = await projectGeofence(c, input.projectId);
      const out: Array<{ clientRef: string; kind: string; status: string }> = [];
      for (const log of input.dailyLogs) {
        const r = await c.query(
          `INSERT INTO daily_logs (id, org_id, project_id, author_id, log_date, notes, manpower_count, weather, client_ref, offline_synced)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true)
           ON CONFLICT (client_ref) DO NOTHING RETURNING id`,
          [newId(), orgId, input.projectId, userId, log.logDate, log.notes,
           log.manpowerCount ?? null, log.weather ?? null, log.clientRef],
        );
        out.push({ clientRef: log.clientRef, kind: "dailyLog", status: r.rowCount ? "created" : "duplicate" });
      }
      for (const te of input.timeEntries) {
        const ok = geofenceCheck(fence, te);
        const r = await c.query(
          `INSERT INTO time_entries (id, org_id, project_id, user_id, clock_in_at, clock_out_at, in_lat, in_lng, geofence_ok, client_ref, offline_synced)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)
           ON CONFLICT (client_ref) DO NOTHING RETURNING id`,
          [newId(), orgId, input.projectId, userId, te.clockInAt, te.clockOutAt ?? null,
           te.lat ?? null, te.lng ?? null, ok, te.clientRef],
        );
        out.push({ clientRef: te.clientRef, kind: "timeEntry", status: r.rowCount ? "created" : "duplicate" });
      }
      return out;
    });
    res.json({ results });
  } catch (err) { next(err); }
});

/** Diary entries are changed by whoever wrote them, or by a manager. */
async function assertMayChangeLog(c: pg.PoolClient, auth: Parameters<typeof assertEntityAccess>[1], id: string) {
  await assertEntityAccess(c, auth, "DAILY_LOG", id, "Diary entry not found");
  const r = await c.query(`SELECT author_id AS a FROM daily_logs WHERE id = $1`, [id]);
  if (r.rows[0].a !== auth.userId && !seesPrices(auth.role))
    throw new AppError(403, "FORBIDDEN", "You can change only your own diary entries");
}

fieldRouter.patch("/daily-logs/:id", async (req, res, next) => {
  try {
    const input = DailyLogUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      await assertMayChangeLog(c, req.auth!, req.params.id);
      return (await c.query(
        `UPDATE daily_logs SET notes = COALESCE($2, notes),
                manpower_count = CASE WHEN $3::boolean THEN $4::int ELSE manpower_count END,
                weather = CASE WHEN $5::boolean THEN $6 ELSE weather END
          WHERE id = $1 RETURNING id`,
        [req.params.id, input.notes ?? null, input.manpowerCount !== undefined, input.manpowerCount ?? null,
         input.weather !== undefined, input.weather ?? null])).rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

fieldRouter.delete("/daily-logs/:id", async (req, res, next) => {
  try {
    await withTenant(req.auth!.orgId, async (c) => {
      await assertMayChangeLog(c, req.auth!, req.params.id);
      await c.query("DELETE FROM daily_logs WHERE id = $1", [req.params.id]);
    });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});
