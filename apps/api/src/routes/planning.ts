import { Router } from "express";
import {
  AppError, DependencySchema, ScheduleError, TaskProgressSchema, TaskUpdateSchema, TaskUpsertSchema,
  addDays, computeSchedule, fromDay, rollupProgress, slipDays, toDay,
} from "@erp/shared";
import { newId, withTenant } from "@erp/db";
import type pg from "pg";
import { requireAuth, requireRole } from "../middleware/auth.js";
import { assertEntityAccess, guardProjectParam } from "../lib/access.js";

export const planningRouter = Router();
planningRouter.use(requireAuth);
planningRouter.param("projectId", guardProjectParam);

const today = () => new Date().toISOString().slice(0, 10);

async function loadPlan(c: pg.PoolClient, projectId: string) {
  const p = await c.query(
    `SELECT id, name, start_date AS "startDate", built_area_sqft AS "areaSqFt"
       FROM projects WHERE id = $1`, [projectId]);
  if (!p.rowCount) throw new AppError(404, "NOT_FOUND", "Project not found");

  const tasks = await c.query(
    `SELECT t.id, t.title, t.status, t.duration_days AS "durationDays",
            to_char(t.planned_start,'YYYY-MM-DD') AS "plannedStart",
            to_char(t.baseline_end,'YYYY-MM-DD')  AS "baselineEnd",
            to_char(t.actual_start,'YYYY-MM-DD')  AS "actualStart",
            to_char(t.actual_end,'YYYY-MM-DD')    AS "actualEnd",
            t.progress_pct AS "progressPct", t.assignee_id AS "assigneeId",
            t.requires_photo AS "requiresPhoto",
            t.completion_photo_doc_id AS "completionPhotoDocId",
            t.boq_item_id AS "boqItemId", t.qty_planned AS "qtyPlanned",
            u.name AS assignee
       FROM tasks t LEFT JOIN users u ON u.id = t.assignee_id
      WHERE t.project_id = $1 ORDER BY t.planned_start NULLS LAST, t.id`, [projectId]);

  const deps = await c.query(
    `SELECT d.predecessor_id AS "predecessorId", d.successor_id AS "successorId", d.lag_days AS "lagDays"
       FROM task_dependencies d JOIN tasks t ON t.id = d.successor_id
      WHERE t.project_id = $1`, [projectId]);

  const rows = tasks.rows.map((t) => ({ ...t, progressPct: Number(t.progressPct) }));
  const start = p.rows[0].startDate
    ? new Date(p.rows[0].startDate).toISOString().slice(0, 10)
    : today();
  return { project: p.rows[0], tasks: rows, deps: deps.rows, start };
}

/* ---------- tasks ---------- */

planningRouter.post(
  "/projects/:projectId/tasks",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = TaskUpsertSchema.parse(req.body);
      const { orgId } = req.auth!;
      const task = await withTenant(orgId, async (c) => {
        const r = await c.query(
          `INSERT INTO tasks (id, org_id, project_id, phase_id, title, duration_days,
                              planned_start, assignee_id, boq_item_id, qty_planned, requires_photo)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
           RETURNING id, title, duration_days AS "durationDays", requires_photo AS "requiresPhoto"`,
          [newId(), orgId, req.params.projectId, input.phaseId ?? null, input.title,
           input.durationDays, input.plannedStart ?? null, input.assigneeId ?? null,
           input.boqItemId ?? null, input.qtyPlanned ?? null, input.requiresPhoto],
        );
        return r.rows[0];
      });
      res.status(201).json(task);
    } catch (err) { next(err); }
  },
);

planningRouter.post(
  "/projects/:projectId/dependencies",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const input = DependencySchema.parse(req.body);
      const { orgId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        await c.query(
          `INSERT INTO task_dependencies (id, org_id, predecessor_id, successor_id, lag_days)
           VALUES ($1,$2,$3,$4,$5) ON CONFLICT (predecessor_id, successor_id) DO NOTHING`,
          [newId(), orgId, input.predecessorId, input.successorId, input.lagDays],
        );
        // reject the link immediately if it creates a loop
        const plan = await loadPlan(c, req.params.projectId);
        try {
          computeSchedule(plan.tasks, plan.deps, plan.start);
        } catch (e) {
          if (e instanceof ScheduleError) {
            await c.query(
              "DELETE FROM task_dependencies WHERE predecessor_id = $1 AND successor_id = $2",
              [input.predecessorId, input.successorId]);
            throw new AppError(409, "CONFLICT", e.message);
          }
          throw e;
        }
        return { linked: true };
      });
      res.status(201).json(out);
    } catch (err) { next(err); }
  },
);

planningRouter.patch("/tasks/:id/progress", async (req, res, next) => {
  try {
    const input = TaskProgressSchema.parse(req.body);
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "TASK", req.params.id, "Task not found");
      const status = input.progressPct >= 100 ? "DONE" : input.progressPct > 0 ? "IN_PROGRESS" : "TODO";

      const t = await c.query(
        `SELECT requires_photo AS "requiresPhoto" FROM tasks WHERE id = $1`, [req.params.id]);
      if (!t.rowCount) throw new AppError(404, "NOT_FOUND", "Task not found");

      // Same rule as inspection evidence: reject outright rather than
      // accepting a done task with a photo that never arrives.
      if (t.rows[0].requiresPhoto && input.progressPct >= 100 && !input.completionPhotoDocId) {
        throw new AppError(400, "VALIDATION", "This task needs a photo of the finished work", {
          completionPhotoDocId: "Upload the photo, then send the id returned by /documents",
        });
      }
      if (input.completionPhotoDocId) {
        const doc = await c.query(
          `SELECT mime_type AS "mimeType" FROM documents WHERE id = $1`,
          [input.completionPhotoDocId]);
        if (!doc.rowCount || !String(doc.rows[0].mimeType).startsWith("image/")) {
          throw new AppError(400, "VALIDATION", "Photo not found or not an image", {
            completionPhotoDocId: "Upload an image first",
          });
        }
        await c.query(
          "UPDATE documents SET entity_type = 'TASK', entity_id = $2 WHERE id = $1",
          [input.completionPhotoDocId, req.params.id]);
      }

      const r = await c.query(
        `UPDATE tasks SET progress_pct = $2::numeric, status = $3,
                completion_photo_doc_id = COALESCE($6::text, completion_photo_doc_id),
                actual_start = COALESCE($4::date, actual_start,
                  CASE WHEN $2::numeric > 0 AND actual_start IS NULL THEN CURRENT_DATE END),
                actual_end = COALESCE($5::date,
                  CASE WHEN $2::numeric >= 100 THEN CURRENT_DATE END, actual_end)
          WHERE id = $1
          RETURNING id, progress_pct AS "progressPct", status,
                    completion_photo_doc_id AS "completionPhotoDocId"`,
        [req.params.id, input.progressPct, status,
         input.actualStart ?? null, input.actualEnd ?? null,
         input.completionPhotoDocId ?? null],
      );
      return r.rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

/* ---------- the schedule ---------- */

planningRouter.get("/projects/:projectId/schedule", async (req, res, next) => {
  try {
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const plan = await loadPlan(c, req.params.projectId);
      let sched;
      try {
        sched = computeSchedule(plan.tasks, plan.deps, plan.start);
      } catch (e) {
        if (e instanceof ScheduleError) throw new AppError(409, "CONFLICT", e.message);
        throw e;
      }
      const byId = new Map(sched.map((s) => [s.id, s]));
      const tasks = plan.tasks.map((t) => {
        const s = byId.get(t.id)!;
        return {
          ...t,
          plannedStart: s.start, plannedEnd: s.end,
          floatDays: s.floatDays, critical: s.critical,
          slipDays: slipDays(t.baselineEnd, s.end),
        };
      });
      const finish = sched.length ? sched.reduce((a, b) => (a.end > b.end ? a : b)).end : null;
      const baselineFinish = plan.tasks
        .map((t) => t.baselineEnd).filter(Boolean).sort().pop() ?? null;
      return {
        projectId: plan.project.id,
        name: plan.project.name,
        start: plan.start,
        forecastFinish: finish,
        baselineFinish,
        slipDays: slipDays(baselineFinish, finish),
        progressPct: rollupProgress(plan.tasks),
        criticalCount: sched.filter((s) => s.critical).length,
        tasks,
      };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** Freeze the current computed plan as the baseline everything is measured against. */
planningRouter.post(
  "/projects/:projectId/baseline",
  requireRole("OWNER_ADMIN", "PROJECT_MANAGER"),
  async (req, res, next) => {
    try {
      const { orgId } = req.auth!;
      const out = await withTenant(orgId, async (c) => {
        const plan = await loadPlan(c, req.params.projectId);
        const sched = computeSchedule(plan.tasks, plan.deps, plan.start);
        for (const s of sched) {
          await c.query(
            `UPDATE tasks SET baseline_start = $2::date, baseline_end = $3::date,
                    planned_start = COALESCE(planned_start, $2::date)
              WHERE id = $1`, [s.id, s.start, s.end]);
        }
        await c.query("UPDATE projects SET baseline_set_at = now() WHERE id = $1",
          [req.params.projectId]);
        return { baselinedTasks: sched.length };
      });
      res.json(out);
    } catch (err) { next(err); }
  },
);

/* ---------- look-ahead ---------- */

/** What is due in the next N weeks, who owns it, and what is holding it up. */
planningRouter.get("/projects/:projectId/look-ahead", async (req, res, next) => {
  try {
    const weeks = Math.min(12, Math.max(1, Number(req.query.weeks ?? 3)));
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const plan = await loadPlan(c, req.params.projectId);
      const sched = computeSchedule(plan.tasks, plan.deps, plan.start);
      const byId = new Map(sched.map((s) => [s.id, s]));
      const taskById = new Map(plan.tasks.map((t) => [t.id, t]));
      const from = today();
      const to = addDays(from, weeks * 7);

      const items = plan.tasks
        .map((t) => ({ t, s: byId.get(t.id)! }))
        .filter(({ t, s }) => t.progressPct < 100 && s.start <= to && s.end >= from)
        .map(({ t, s }) => {
          const blockers = plan.deps
            .filter((d) => d.successorId === t.id)
            .map((d) => taskById.get(d.predecessorId))
            .filter((p) => p && p.progressPct < 100)
            .map((p) => ({ id: p!.id, title: p!.title, progressPct: p!.progressPct }));
          return {
            id: t.id, title: t.title, assignee: t.assignee,
            start: s.start, end: s.end,
            progressPct: t.progressPct,
            critical: s.critical,
            floatDays: s.floatDays,
            startsLate: !!t.baselineEnd && s.end > t.baselineEnd,
            blockedBy: blockers,
          };
        })
        .sort((a, b) => a.start.localeCompare(b.start));

      return { projectId: plan.project.id, window: { from, to, weeks }, items };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/* ---------- material forecast: schedule × BOQ × stock ---------- */

/**
 * The reason planning belongs in the ERP rather than a standalone tool:
 * a dated schedule plus BOQ quantities plus the live stock ledger gives
 * "order this much, by this date" — which no scheduling tool can compute
 * because it cannot see your godown.
 */
planningRouter.get("/projects/:projectId/material-forecast", async (req, res, next) => {
  try {
    const weeks = Math.min(26, Math.max(1, Number(req.query.weeks ?? 4)));
    const { orgId } = req.auth!;
    const out = await withTenant(orgId, async (c) => {
      const plan = await loadPlan(c, req.params.projectId);
      const sched = computeSchedule(plan.tasks, plan.deps, plan.start);
      const byId = new Map(sched.map((s) => [s.id, s]));
      const from = today();
      const to = addDays(from, weeks * 7);

      // what the schedule consumes, per material, inside the window
      const need = new Map<string, { qty: number; earliest: string }>();
      for (const t of plan.tasks) {
        if (!t.boqItemId || !t.qtyPlanned || t.progressPct >= 100) continue;
        const s = byId.get(t.id)!;
        if (s.start > to) continue;
        const boq = await c.query(
          `SELECT stock_item_id AS "stockItemId" FROM boq_items WHERE id = $1`, [t.boqItemId]);
        const sid = boq.rows[0]?.stockItemId;
        if (!sid) continue;
        const remaining = Number(t.qtyPlanned) * (1 - t.progressPct / 100);
        const cur = need.get(sid);
        if (cur) {
          cur.qty += remaining;
          if (s.start < cur.earliest) cur.earliest = s.start;
        } else {
          need.set(sid, { qty: remaining, earliest: s.start });
        }
      }
      if (!need.size) {
        return { projectId: plan.project.id, window: { from, to, weeks }, items: [],
                 note: "No scheduled tasks are linked to BOQ materials in this window." };
      }

      const ids = [...need.keys()];
      const stock = await c.query(
        `SELECT si.id, si.name, si.unit, si.lead_time_days AS "leadDays",
                COALESCE(SUM(CASE WHEN m.type IN ('MRN','ADJUSTMENT') THEN m.qty
                                  WHEN m.type = 'ISSUE' THEN -m.qty ELSE 0 END), 0) AS "onHand"
           FROM stock_items si
           LEFT JOIN stock_movements m ON m.stock_item_id = si.id AND m.project_id = $2
          WHERE si.id = ANY($1) GROUP BY si.id`, [ids, req.params.projectId]);

      // already ordered but not yet received
      const onOrder = await c.query(
        `SELECT l.stock_item_id AS id, COALESCE(SUM(l.qty),0) AS qty
           FROM purchase_order_lines l JOIN purchase_orders po ON po.id = l.po_id
          WHERE po.project_id = $2 AND po.status = 'APPROVED' AND l.stock_item_id = ANY($1)
          GROUP BY l.stock_item_id`, [ids, req.params.projectId]);
      const ordered = new Map(onOrder.rows.map((r) => [r.id, Number(r.qty)]));

      const items = stock.rows.map((s) => {
        const n = need.get(s.id)!;
        const onHand = Number(s.onHand);
        const inTransit = ordered.get(s.id) ?? 0;
        const shortfall = Math.max(0, n.qty - onHand - inTransit);
        return {
          stockItemId: s.id, name: s.name, unit: s.unit,
          requiredQty: Math.round(n.qty * 1000) / 1000,
          onHand, onOrder: inTransit,
          shortfall: Math.round(shortfall * 1000) / 1000,
          neededBy: n.earliest,
          orderBy: fromDay(toDay(n.earliest) - Number(s.leadDays)),
          urgent: shortfall > 0 && toDay(n.earliest) - Number(s.leadDays) <= toDay(from),
        };
      }).sort((a, b) => a.orderBy.localeCompare(b.orderBy));

      return { projectId: plan.project.id, window: { from, to, weeks }, items };
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** PATCH /tasks/:id — managers change a task's name, length or start. */
planningRouter.patch("/tasks/:id", requireRole("OWNER_ADMIN", "PROJECT_MANAGER"), async (req, res, next) => {
  try {
    const input = TaskUpdateSchema.parse(req.body);
    const out = await withTenant(req.auth!.orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "TASK", req.params.id, "Task not found");
      return (await c.query(
        `UPDATE tasks SET title = COALESCE($2, title), duration_days = COALESCE($3, duration_days),
                planned_start = COALESCE($4::date, planned_start), requires_photo = COALESCE($5, requires_photo)
          WHERE id = $1 RETURNING id, title`,
        [req.params.id, input.title ?? null, input.durationDays ?? null,
         input.plannedStart ?? null, input.requiresPhoto ?? null])).rows[0];
    });
    res.json(out);
  } catch (err) { next(err); }
});

/** DELETE /tasks/:id — managers remove a task; its links to other tasks go with it. */
planningRouter.delete("/tasks/:id", requireRole("OWNER_ADMIN", "PROJECT_MANAGER"), async (req, res, next) => {
  try {
    await withTenant(req.auth!.orgId, async (c) => {
      await assertEntityAccess(c, req.auth!, "TASK", req.params.id, "Task not found");
      await c.query("DELETE FROM tasks WHERE id = $1", [req.params.id]);
    });
    res.json({ deleted: true });
  } catch (err) { next(err); }
});
