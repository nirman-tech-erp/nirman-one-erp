import { z } from "zod";

/* ---------- error contract (FR-API-02) ---------- */

export const ErrorCodes = {
  VALIDATION: "VALIDATION",
  UNAUTHORIZED: "UNAUTHORIZED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  EMAIL_EXISTS: "EMAIL_EXISTS",
  ORG_SELECTION_REQUIRED: "ORG_SELECTION_REQUIRED",
  INVALID_CREDENTIALS: "INVALID_CREDENTIALS",
  TOKEN_REUSED: "TOKEN_REUSED",
  RATE_LIMITED: "RATE_LIMITED",
  CONFLICT: "CONFLICT",
  INTERNAL: "INTERNAL",
} as const;
export type ErrorCode = keyof typeof ErrorCodes;

export class AppError extends Error {
  constructor(
    public status: number,
    public code: ErrorCode,
    message: string,
    public fields?: Record<string, string>,
    public details?: unknown,
  ) {
    super(message);
  }
}

/* ---------- human-readable refs (FR-API-05) ---------- */

export function formatRef(prefix: string, year: number, n: number): string {
  return `${prefix}-${year}-${String(n).padStart(4, "0")}`;
}

/* ---------- auth schemas ---------- */

export const RegisterOrgSchema = z.object({
  orgName: z.string().min(2).max(120),
  name: z.string().min(2).max(120),
  email: z.string().email().toLowerCase(),
  password: z.string().min(10).max(200),
});
export type RegisterOrgInput = z.infer<typeof RegisterOrgSchema>;

export const LoginSchema = z.object({
  email: z.string().email().toLowerCase(),
  password: z.string().min(1),
  orgId: z.string().optional(),
});
export type LoginInput = z.infer<typeof LoginSchema>;

export const Roles = [
  "OWNER_ADMIN",      // the proprietor — every site, every rupee, the only role that adds people
  "PROJECT_MANAGER",  // runs the sites they are put on, including the money for those sites
  "SITE_ENGINEER",    // works on the sites they are put on — tasks, material, logs; never sees prices
] as const;
export type Role = (typeof Roles)[number];

/**
 * Who sees the whole company versus only the sites they are put on.
 * Only the owner sees everything. Everyone else is scoped by explicit
 * project assignment, so an engineer at one tower cannot read another
 * site's rates or margins.
 */
export const ORG_WIDE_ROLES: readonly Role[] = ["OWNER_ADMIN"];
export const isOrgWide = (role: Role) => ORG_WIDE_ROLES.includes(role);

/** Site engineers work with quantities only — rates and rupee totals are withheld. */
export const seesPrices = (role: Role) => role !== "SITE_ENGINEER";

/** Plain-language labels for the team screen. */
export const RoleLabels: Record<Role, string> = {
  OWNER_ADMIN: "Owner",
  PROJECT_MANAGER: "Project Manager",
  SITE_ENGINEER: "Site Engineer",
};

export const CreateMemberSchema = z.object({
  name: z.string().min(2).max(120),
  email: z.string().email().toLowerCase(),
  password: z.string().min(10).max(200),
  role: z.enum(Roles),
  projectIds: z.array(z.string()).max(200).default([]),
});

export const UpdateMemberSchema = z.object({
  role: z.enum(Roles).optional(),
  active: z.boolean().optional(),
});

export const AssignProjectsSchema = z.object({
  projectIds: z.array(z.string()).min(1).max(200),
});

/** Replace a person's site list in one go (the Team screen's checkboxes). */
export const SetProjectsSchema = z.object({
  projectIds: z.array(z.string()).max(200),
});

/* ---------- project schemas ---------- */

export const CreateProjectSchema = z.object({
  name: z.string().min(2).max(200),
  code: z.string().min(2).max(30).optional(),
  clientName: z.string().max(200).optional(),
  city: z.string().max(120).optional(),
  builtAreaSqFt: z.number().positive(),
  contractValue: z.number().positive().optional(),
});
export type CreateProjectInput = z.infer<typeof CreateProjectSchema>;

export const CursorQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/* ---------- field schemas (Phase 3) ---------- */

export const DailyLogSchema = z.object({
  logDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  notes: z.string().min(1).max(5000),
  manpowerCount: z.number().int().min(0).optional(),
  weather: z.string().max(60).optional(),
  clientRef: z.string().uuid().optional(),
});
export type DailyLogInput = z.infer<typeof DailyLogSchema>;

/**
 * Clock-in requires a selfie, same enforcement shape as
 * InspectionResultSchema: the mutation is rejected outright rather than
 * accepting a "photo pending" row that nobody ever goes back to fill.
 */
export const ClockInSchema = z.object({
  photoDocId: z.string().min(1, "A selfie is required to clock in"),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
  clientRef: z.string().uuid().optional(),
});

/** Clock-out photo is optional — see the reasoning in migration 0006. */
export const ClockOutSchema = z.object({
  photoDocId: z.string().min(1).optional(),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});

export const SiteSchema = z.object({
  name: z.string().min(1).max(120),
  geofenceLat: z.number().min(-90).max(90).optional(),
  geofenceLng: z.number().min(-180).max(180).optional(),
  geofenceRadiusM: z.number().int().positive().max(5000).optional(),
});

export const InspectionCreateSchema = z.object({
  title: z.string().min(2).max(200),
  milestoneId: z.string().optional(),
  clientRef: z.string().uuid().optional(),
  items: z.array(z.object({ description: z.string().min(1).max(500) })).min(1).max(100),
});

export const InspectionResultSchema = z.object({
  result: z.enum(["PASS", "FAIL"]),
  photoDocId: z.string().min(1),
  remark: z.string().max(1000).optional(),
});

export const LeadSchema = z.object({
  name: z.string().min(2).max(200),
  phone: z.string().max(20).optional(),
  source: z.string().max(120).optional(),
  notes: z.string().max(2000).optional(),
});
export const LeadStatuses = ["NEW", "CONTACTED", "SITE_VISIT", "NEGOTIATION", "LOST"] as const;
export const LeadUpdateSchema = z.object({
  status: z.enum(LeadStatuses).optional(),
  notes: z.string().max(2000).optional(),
  name: z.string().min(2).max(200).optional(),
  phone: z.string().max(20).optional(),
  source: z.string().max(120).optional(),
});
export const LeadConvertSchema = z.object({
  projectName: z.string().min(2).max(200),
  builtAreaSqFt: z.number().positive(),
  city: z.string().max(120).optional(),
});

export const DocumentCreateSchema = z.object({
  entityType: z.enum(["PROJECT", "TIME_ENTRY", "TASK", "INSPECTION_ITEM", "EXPENSE", "PURCHASE_ORDER"]),
  entityId: z.string().min(1),
  fileName: z.string().min(1).max(255),
  mimeType: z.string().min(3).max(100),
  sizeBytes: z.number().int().positive().max(25 * 1024 * 1024),
});

export const SyncBatchSchema = z.object({
  projectId: z.string().min(1),
  dailyLogs: z.array(DailyLogSchema.extend({ clientRef: z.string().uuid() })).default([]),
  timeEntries: z
    .array(
      z.object({
        clientRef: z.string().uuid(),
        clockInAt: z.string().datetime(),
        clockOutAt: z.string().datetime().optional(),
        lat: z.number().optional(),
        lng: z.number().optional(),
      }),
    )
    .default([]),
});

/* ---------- geofence (FR-PRJ-04/05) ---------- */

export function haversineMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** true / false when computable, null when site has no geofence or no coords given. */
export function geofenceCheck(
  site: { lat: number | null; lng: number | null; radiusM: number | null },
  point: { lat?: number; lng?: number },
): boolean | null {
  if (site.lat == null || site.lng == null || site.radiusM == null) return null;
  if (point.lat == null || point.lng == null) return null;
  return haversineMeters(site.lat, site.lng, point.lat, point.lng) <= site.radiusM;
}

/* ---------- Phase 4/5 schemas ---------- */

export const VendorSchema = z.object({
  name: z.string().min(2).max(200),
  gstin: z.string().max(15).optional(),
  pan: z.string().max(10).optional(),
  partyType: z.enum(["INDIVIDUAL", "COMPANY"]).default("COMPANY"),
});

export const BoqItemSchema = z.object({
  code: z.string().min(1).max(30),
  description: z.string().min(1).max(500),
  unit: z.string().min(1).max(20),
  estQty: z.number().positive(),
  estRate: z.number().positive(),
});

export const PoCreateSchema = z.object({
  projectId: z.string().min(1),
  vendorId: z.string().min(1),
  notes: z.string().max(2000).optional(),
  lines: z.array(z.object({
    description: z.string().min(1).max(300),
    hsn: z.string().max(10).optional(),
    stockItemId: z.string().optional(),
    boqItemId: z.string().optional(),
    qty: z.number().positive(),
    unit: z.string().min(1).max(20),
    rate: z.number().positive(),
    gstPct: z.number().min(0).max(28).default(18),
  })).min(1).max(200),
});

export const StockItemSchema = z.object({
  name: z.string().min(1).max(200),
  hsn: z.string().max(10).optional(),
  unit: z.string().min(1).max(20),
  minLevel: z.number().nonnegative().optional(),
});

export const MrnSchema = z.object({
  poId: z.string().min(1),
  siteId: z.string().min(1),
  // rate is optional: a Site Engineer receiving material never sees prices, so the PO rate is used
  lines: z.array(z.object({ stockItemId: z.string(), qty: z.number().positive(), rate: z.number().positive().optional() })).min(1),
});
export const IssueSchema = z.object({
  siteId: z.string().min(1),
  projectId: z.string().min(1),
  stockItemId: z.string().min(1),
  qty: z.number().positive(),
});

export const InvoiceCreateSchema = z.object({
  projectId: z.string().min(1),
  type: z.enum(["TAX_INVOICE", "RA_BILL"]),
  placeOfSupply: z.string().length(2),
  gstPct: z.number().min(0).max(28).default(18),
  workValue: z.number().positive(),
  retentionPct: z.number().min(0).max(20).default(0),
});

export const PaymentSchema = z.object({
  direction: z.enum(["RECEIPT", "DISBURSEMENT"]),
  invoiceId: z.string().optional(),
  vendorId: z.string().optional(),
  amount: z.number().positive(),
  tdsSection: z.string().max(10).optional(),
  tdsPct: z.number().min(0).max(10).default(0),
  method: z.string().max(30).optional(),
});

export const ExpenseCreateSchema = z.object({
  projectId: z.string().min(1),
  description: z.string().min(1).max(500),
  amount: z.number().positive(),
  costCode: z.string().max(30).optional(),
  clientRef: z.string().uuid().optional(),
});

/* ---------- tax engine: GST_IN (versioned rules live server-side) ---------- */

export const r2 = (n: number) => Math.round(n * 100) / 100;

export function gstSplit(orgState: string, placeOfSupply: string, taxable: number, gstPct: number) {
  const tax = r2((taxable * gstPct) / 100);
  if (orgState === placeOfSupply) {
    const half = r2(tax / 2);
    return { cgst: half, sgst: r2(tax - half), igst: 0, tax };
  }
  return { cgst: 0, sgst: 0, igst: tax, tax };
}

/** RA bill: work value → retention withheld → taxable → GST → net receivable. */
export function raBillCompute(workValue: number, retentionPct: number, orgState: string, pos: string, gstPct: number) {
  const retentionAmt = r2((workValue * retentionPct) / 100);
  const taxable = r2(workValue - retentionAmt);
  const split = gstSplit(orgState, pos, taxable, gstPct);
  return { retentionAmt, taxable, ...split, total: r2(taxable + split.tax) };
}

export function tdsCompute(amount: number, tdsPct: number) {
  return r2((amount * tdsPct) / 100);
}

/* ================= planning & scheduling =================
   Dates are calendar days, not working days: Indian sites commonly
   run six or seven days a week, and slab pours don't pause for
   Sunday. A working-calendar can be layered on later if a customer
   needs it. Finish-to-start dependencies only in v1.
   ========================================================= */

const DAY_MS = 86400000;
export const toDay = (iso: string) => Math.round(Date.parse(iso + "T00:00:00Z") / DAY_MS);
export const fromDay = (d: number) => new Date(d * DAY_MS).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => fromDay(toDay(iso) + n);

export interface SchedTask {
  id: string;
  durationDays: number;
  plannedStart?: string | null;
  progressPct?: number;
}
export interface SchedDep {
  predecessorId: string;
  successorId: string;
  lagDays?: number;
}
export interface SchedResult {
  id: string;
  start: string;
  end: string;
  floatDays: number;
  critical: boolean;
}

export class ScheduleError extends Error {}

/**
 * Forward pass for dates, backward pass for float. A task with zero
 * float is on the critical path — delay it and the whole project moves.
 * Throws on a dependency cycle rather than looping forever.
 */
export function computeSchedule(
  tasks: SchedTask[],
  deps: SchedDep[],
  projectStart: string,
): SchedResult[] {
  if (!tasks.length) return [];
  const ids = new Set(tasks.map((t) => t.id));
  const edges = deps.filter((d) => ids.has(d.predecessorId) && ids.has(d.successorId));

  const preds = new Map<string, SchedDep[]>();
  const succs = new Map<string, SchedDep[]>();
  const indeg = new Map<string, number>();
  for (const t of tasks) { preds.set(t.id, []); succs.set(t.id, []); indeg.set(t.id, 0); }
  for (const e of edges) {
    preds.get(e.successorId)!.push(e);
    succs.get(e.predecessorId)!.push(e);
    indeg.set(e.successorId, indeg.get(e.successorId)! + 1);
  }

  // Kahn's algorithm — anything left over is part of a cycle.
  const queue = tasks.filter((t) => indeg.get(t.id) === 0).map((t) => t.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const e of succs.get(id)!) {
      indeg.set(e.successorId, indeg.get(e.successorId)! - 1);
      if (indeg.get(e.successorId) === 0) queue.push(e.successorId);
    }
  }
  if (order.length !== tasks.length) {
    throw new ScheduleError("These tasks depend on each other in a loop — remove one link to continue.");
  }

  const byId = new Map(tasks.map((t) => [t.id, t]));
  const dur = (id: string) => Math.max(1, byId.get(id)!.durationDays || 1);
  const start = new Map<string, number>();
  const end = new Map<string, number>();
  const anchor = toDay(projectStart);

  for (const id of order) {
    const t = byId.get(id)!;
    let es = t.plannedStart ? toDay(t.plannedStart) : anchor;
    for (const e of preds.get(id)!) {
      // finish-to-start: successor begins the day after predecessor ends
      es = Math.max(es, end.get(e.predecessorId)! + 1 + (e.lagDays ?? 0));
    }
    start.set(id, es);
    end.set(id, es + dur(id) - 1);
  }

  const projectEnd = Math.max(...order.map((id) => end.get(id)!));
  const lateFinish = new Map<string, number>();
  for (const id of [...order].reverse()) {
    let lf = projectEnd;
    const out = succs.get(id)!;
    if (out.length) {
      lf = Math.min(...out.map((e) => lateFinish.get(e.successorId)! - dur(e.successorId) - (e.lagDays ?? 0)));
    }
    lateFinish.set(id, lf);
  }

  return order.map((id) => {
    const slack = lateFinish.get(id)! - end.get(id)!;
    return {
      id,
      start: fromDay(start.get(id)!),
      end: fromDay(end.get(id)!),
      floatDays: slack,
      critical: slack <= 0,
    };
  });
}

/** Duration-weighted progress — a 30-day task counts more than a 1-day one. */
export function rollupProgress(tasks: SchedTask[]): number {
  const total = tasks.reduce((s, t) => s + Math.max(1, t.durationDays || 1), 0);
  if (!total) return 0;
  const done = tasks.reduce(
    (s, t) => s + Math.max(1, t.durationDays || 1) * ((t.progressPct ?? 0) / 100), 0);
  return r2((done / total) * 100);
}

/** Days late against the approved baseline. Negative means ahead. */
export function slipDays(baselineEnd?: string | null, forecastEnd?: string | null): number | null {
  if (!baselineEnd || !forecastEnd) return null;
  return toDay(forecastEnd) - toDay(baselineEnd);
}

export const TaskUpsertSchema = z.object({
  title: z.string().min(1).max(200),
  phaseId: z.string().optional(),
  durationDays: z.number().int().min(1).max(3650).default(1),
  plannedStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  assigneeId: z.string().optional(),
  boqItemId: z.string().optional(),
  qtyPlanned: z.number().positive().optional(),
  requiresPhoto: z.boolean().default(false),
});

export const TaskProgressSchema = z.object({
  progressPct: z.number().min(0).max(100),
  /** Required when the task carries requiresPhoto and is being completed. */
  completionPhotoDocId: z.string().min(1).optional(),
  actualStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  actualEnd: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const DependencySchema = z.object({
  predecessorId: z.string().min(1),
  successorId: z.string().min(1),
  lagDays: z.number().int().min(0).max(365).default(0),
});


/* ---------- editing (Phase 5) ---------- */

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const ProjectUpdateSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  clientName: z.string().max(200).optional(),
  city: z.string().max(120).optional(),
  builtAreaSqFt: z.number().positive().optional(),
  contractValue: z.number().positive().nullable().optional(),
});

export const TaskUpdateSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  durationDays: z.number().int().min(1).max(3650).optional(),
  plannedStart: date.optional(),
  requiresPhoto: z.boolean().optional(),
});

export const DailyLogUpdateSchema = z.object({
  notes: z.string().min(1).max(5000).optional(),
  manpowerCount: z.number().int().min(0).nullable().optional(),
  weather: z.string().max(60).nullable().optional(),
});

export const PoUpdateSchema = PoCreateSchema.omit({ projectId: true }).partial();

export const ExpenseUpdateSchema = z.object({
  description: z.string().min(1).max(500).optional(),
  amount: z.number().positive().optional(),
  costCode: z.string().max(30).optional(),
});

export const VendorUpdateSchema = z.object({
  name: z.string().min(2).max(200).optional(),
  gstin: z.string().max(15).nullable().optional(),
  pan: z.string().max(10).nullable().optional(),
});

export const StockItemUpdateSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  hsn: z.string().max(10).nullable().optional(),
  minLevel: z.number().nonnegative().nullable().optional(),
});

/* ---------- attendance (Phase 5) ---------- */

export const WorkerSchema = z.object({
  name: z.string().min(2).max(120),
  trade: z.string().min(2).max(60).default("Helper"),
  contractor: z.string().max(120).optional(),
  phone: z.string().max(20).optional(),
  dailyWage: z.number().positive().max(100000).optional(),
});
export const WorkerUpdateSchema = WorkerSchema.partial().extend({
  dailyWage: z.number().positive().max(100000).nullable().optional(),
  active: z.boolean().optional(),
});

export const AttendanceStatuses = ["P", "H", "A"] as const;
export const AttendanceSaveSchema = z.object({
  date,
  marks: z.array(z.object({
    workerId: z.string().min(1),
    status: z.enum(AttendanceStatuses),
    overtimeHours: z.number().min(0).max(12).default(0),
  })).min(1).max(500),
});

/** Today's date in India, as YYYY-MM-DD — attendance days follow the site's clock, not the server's. */
export const indiaToday = (now = new Date()) =>
  now.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });

/** Days between two YYYY-MM-DD dates (b − a). */
export const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);
