/**
 * Creates a ready-to-present demo company, "Mannar Builders", with four sites
 * of realistic data and one login per role. LOCAL USE ONLY — the logins all
 * share a simple password, so this refuses to run against anything that is
 * not this computer. Production databases stay empty.
 *
 *   npm run seed:demo          (API must be running: npm run dev)
 *   npm run seed:demo -- --wait   waits up to 2 minutes for the API first
 *                                  (start-windows.bat uses this)
 *
 * Safe to run again: if the company already exists, only the team is brought
 * up to date (people added, roles and sites corrected, old logins switched off).
 */
const API = (process.env.API_URL ?? "http://localhost:4000").trim().replace(/\/+$/, "");

const host = new URL(API).hostname;
if (!["localhost", "127.0.0.1", "::1", "[::1]"].includes(host)) {
  console.error(`\nDemo data is for local use only — refusing to seed ${API}.\n`);
  process.exit(1);
}

if (process.argv.includes("--wait")) {
  const until = Date.now() + 120_000;
  for (;;) {
    const up = await fetch(`${API}/api/v1/health`).then((r) => r.ok).catch(() => false);
    if (up) break;
    if (Date.now() > until) {
      console.error("\nThe API did not start within 2 minutes — demo data not loaded.\n");
      process.exit(1);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
}

export const DEMO_PASSWORD = "Demo@2026!";
// `sites` are positions in SITES below: 0 Pune, 1 Ahmedabad, 2 Mysuru, 3 Nashik
export const DEMO_USERS = [
  { email: "rr@mannar.com", name: "Rajesh Rathod", role: "OWNER_ADMIN", label: "Owner", sites: [] },
  { email: "ak@mannar.com", name: "Amit Kulkarni", role: "PROJECT_MANAGER", label: "Project Manager", sites: [0, 1] },
  { email: "vm@mannar.com", name: "Vikram Mehta", role: "PROJECT_MANAGER", label: "Project Manager", sites: [2, 3] },
  { email: "pd@mannar.com", name: "Priya Deshmukh", role: "SITE_ENGINEER", label: "Site Engineer", sites: [0] },
  { email: "sk@mannar.com", name: "Sanjay Kale", role: "SITE_ENGINEER", label: "Site Engineer", sites: [1] },
  { email: "ms@mannar.com", name: "Meena Shetty", role: "SITE_ENGINEER", label: "Site Engineer", sites: [2] },
  { email: "rj@mannar.com", name: "Rahul Jadhav", role: "SITE_ENGINEER", label: "Site Engineer", sites: [3] },
];
// one small expense each engineer has submitted, waiting for their Project Manager
const ENGINEER_EXPENSES = {
  "pd@mannar.com": ["Binding wire — 2 coils", 6400],
  "sk@mannar.com": ["Curing water tanker", 4200],
  "ms@mannar.com": ["PVC conduit pipes", 8900],
  "rj@mannar.com": ["Safety helmets — 20 nos", 7600],
};
const COMPANY = "Mannar Builders Pvt Ltd";

let token = "";
async function call(method, path, body) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`${method} ${path} → ${data.message ?? res.status}`);
    err.status = res.status;
    err.code = data.code;
    throw err;
  }
  return data;
}

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
};

const owner = DEMO_USERS[0];

// ---------- already set up? ----------
let existing = false;
try {
  token = (await call("POST", "/auth/login", { email: owner.email, password: DEMO_PASSWORD })).accessToken;
  existing = true;
} catch (e) {
  if (e.code !== "INVALID_CREDENTIALS" && e.status !== 401) {
    console.error(`\n${e.message}\n\nIs the API running? Start it with:  npm run dev\n`);
    process.exit(1);
  }
}

try {
  if (existing) {
    console.log("\nDemo company already exists — checking the team.");
  } else {
  const reg = await call("POST", "/auth/register-org", {
    orgName: COMPANY, name: owner.name, email: owner.email, password: DEMO_PASSWORD,
  });
  token = reg.accessToken;
  console.log(`\nCreated ${COMPANY}.`);

  // ---------- shared masters ----------
  const vendors = {
    cement: await call("POST", "/vendors", { name: "Sagar Cement Agencies", gstin: "27AAACS4021F1Z5" }),
    steel: await call("POST", "/vendors", { name: "Jindal Steel Traders", gstin: "27AABCJ8812K1Z2" }),
    aggregate: await call("POST", "/vendors", { name: "Om Sai Sand & Aggregates", partyType: "INDIVIDUAL" }),
    bricks: await call("POST", "/vendors", { name: "Laxmi Brick Works", gstin: "24AAFFL5521M1Z8" }),
  };
  const items = {
    cement: await call("POST", "/stock-items", { name: "OPC 53 Cement", hsn: "2523", unit: "bag", minLevel: 300 }),
    steel: await call("POST", "/stock-items", { name: "TMT Fe550 — 12 mm", hsn: "7214", unit: "MT", minLevel: 5 }),
    sand: await call("POST", "/stock-items", { name: "M-Sand", hsn: "2505", unit: "brass", minLevel: 20 }),
    bricks: await call("POST", "/stock-items", { name: "AAC Blocks 600×200×150", hsn: "6810", unit: "nos", minLevel: 2000 }),
  };
  const rate = { cement: 392, steel: 56400, sand: 4800, bricks: 62 };
  const gst = { cement: 28, steel: 18, sand: 5, bricks: 12 };
  const hsn = { cement: "2523", steel: "7214", sand: "2505", bricks: "6810" };
  const unit = { cement: "bag", steel: "MT", sand: "brass", bricks: "nos" };
  const vendorFor = { cement: "cement", steel: "steel", sand: "aggregate", bricks: "bricks" };

  // ---------- sites ----------
  const SITES = [
    {
      name: "Shree Residency — Tower B", client: "Mehta Developers", city: "Pune", area: 42000, value: 92000000,
      yard: "Tower B yard", state: "27",
      buy: { cement: 1200, steel: 18.5, sand: 60, bricks: 9000 },
      use: { cement: 980, steel: 15, sand: 48, bricks: 7600 },
      bills: [[1000000, true], [1450000, false]],
      expenses: [["Diesel — JCB & mixer", 18600, "CC-SITE", true], ["Crane hire — L9 slab", 120000, "CC-STR", false],
                 ["Labour camp water tanker", 9400, "CC-SITE", true]],
    },
    {
      name: "Galaxy Business Park — Phase 1", client: "Galaxy Infra LLP", city: "Ahmedabad", area: 68000, value: 158000000,
      yard: "Phase 1 store", state: "24",
      buy: { cement: 2200, steel: 32, sand: 90, bricks: 15000 },
      use: { cement: 1500, steel: 20, sand: 55, bricks: 9000 },
      bills: [[2400000, true], [1800000, true]],
      expenses: [["Shuttering ply — 40 sheets", 46800, "CC-STR", true], ["Site security — Nov", 38000, "CC-SITE", true],
                 ["Dewatering pump rent", 64000, "CC-SITE", false]],
    },
    {
      name: "Kaveri Villas (12 units)", client: "Kaveri Homes", city: "Mysuru", area: 26400, value: 61000000,
      yard: "Villa site store", state: "29",
      buy: { cement: 800, steel: 9, sand: 40, bricks: 12000 },
      use: { cement: 520, steel: 4.5, sand: 22, bricks: 5000 },
      bills: [[850000, true]],
      expenses: [["Plumbing sleeves & fittings", 22400, "CC-MEP", true], ["Mason team advance", 30000, "CC-LAB", false]],
    },
    {
      name: "Sai Heights — Wing A", client: "Sai Developers", city: "Nashik", area: 35000, value: 74000000,
      yard: "Wing A godown", state: "27",
      buy: { cement: 600, steel: 12, sand: 30 },
      use: { cement: 410, steel: 8.2, sand: 14 },
      bills: [],
      expenses: [["Soil testing report", 28000, "CC-PRE", true], ["Excavator — 6 days", 72000, "CC-SITE", false]],
    },
  ];

  const projects = [];
  for (const s of SITES) {
    const p = await call("POST", "/projects", {
      name: s.name, clientName: s.client, city: s.city, builtAreaSqFt: s.area, contractValue: s.value,
    });
    projects.push(p);
    const site = await call("POST", `/projects/${p.id}/sites`, { name: s.yard });

    // one purchase order per vendor, approved, then received at the site
    for (const key of Object.keys(s.buy)) {
      const po = await call("POST", "/purchase-orders", {
        projectId: p.id,
        vendorId: vendors[vendorFor[key]].id,
        lines: [{ description: items[key].name, hsn: hsn[key], stockItemId: items[key].id,
                  qty: s.buy[key], unit: unit[key], rate: rate[key], gstPct: gst[key] }],
      });
      await call("POST", `/purchase-orders/${po.id}/approve`);
      await call("POST", "/stock/mrn", {
        poId: po.id, siteId: site.id,
        lines: [{ stockItemId: items[key].id, qty: s.buy[key], rate: rate[key] }],
      });
      if (s.use[key]) {
        await call("POST", "/stock/issue", { siteId: site.id, projectId: p.id, stockItemId: items[key].id, qty: s.use[key] });
      }
    }
    // one more PO still waiting for approval, so the list shows a mix
    await call("POST", "/purchase-orders", {
      projectId: p.id, vendorId: vendors.cement.id,
      lines: [{ description: items.cement.name, hsn: hsn.cement, stockItemId: items.cement.id,
                qty: 400, unit: "bag", rate: rate.cement, gstPct: gst.cement }],
    });

    // RA bills, some collected
    for (const [work, paid] of s.bills) {
      const bill = await call("POST", "/invoices", {
        projectId: p.id, type: "RA_BILL", placeOfSupply: s.state, workValue: work, retentionPct: 5, gstPct: 18,
      });
      if (paid) {
        await call("POST", "/payments", { direction: "RECEIPT", invoiceId: bill.id, amount: bill.total, method: "NEFT" });
      }
    }

    // site expenses, some approved, some waiting for the owner
    for (const [description, amount, costCode, approve] of s.expenses) {
      const e = await call("POST", "/expenses", { projectId: p.id, description, amount, costCode });
      if (approve) await call("POST", `/expenses/${e.id}/approve`);
    }
    console.log(`  ${s.name} — ${s.city}, ${s.area.toLocaleString("en-IN")} sqft`);
  }

  } // end of first-time data

  await ensureSchedules();
  await ensureAttendance();
  await syncTeam();
  printLogins();
} catch (err) {
  console.error(`\n${err.message}\n`);
  process.exit(1);
}

/** Every site gets a labour gang and 30 days of attendance, if it has no workers yet. */
async function ensureAttendance() {
  const GANG = [
    ["Ganesh Shinde", "Mason", 950], ["Mahesh Pawar", "Mason", 950], ["Raju Kamble", "Helper", 600],
    ["Santosh Jadhav", "Helper", 600], ["Bablu Yadav", "Helper", 600], ["Anil More", "Carpenter", 900],
    ["Vijay Gaikwad", "Bar bender", 850], ["Sunita Bhosale", "Helper", 550],
  ];
  const CONTRACTOR = ["Shinde Labour Supply", "Sai Manpower", "Om Labour Contractors", "Patil Construction Labour"];
  const projects = (await call("GET", "/projects?limit=100")).items.sort((a, b) => a.code.localeCompare(b.code));
  // small fixed pseudo-random sequence, so every run of the seed gives the same register
  let r = 7;
  const rand = () => (r = (r * 9301 + 49297) % 233280) / 233280;
  const india = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  for (const [pi, p] of projects.entries()) {
    if ((await call("GET", `/projects/${p.id}/workers?all=1`)).items.length > 0) continue;
    const ids = [];
    for (const [name, trade, wage] of GANG.slice(0, 5 + (pi % 4))) {
      ids.push((await call("POST", `/projects/${p.id}/workers`, {
        name, trade, dailyWage: wage, contractor: CONTRACTOR[pi % CONTRACTOR.length],
      })).id);
    }
    for (let back = 29; back >= 1; back--) {
      const d = new Date(Date.parse(india + "T00:00:00Z") - back * 86400000);
      if (d.getUTCDay() === 0) continue; // sites rest on Sunday
      const marks = ids.map((workerId) => {
        const x = rand();
        return { workerId, status: x < 0.8 ? "P" : x < 0.9 ? "H" : "A", overtimeHours: x < 0.1 ? 2 : 0 };
      });
      await call("PUT", `/projects/${p.id}/attendance`, { date: d.toISOString().slice(0, 10), marks });
    }
    console.log(`  Workers and 30 days of attendance added for ${p.name}.`);
  }
}

/** Every site gets a six-step construction schedule if it has none yet. */
async function ensureSchedules() {
  // declared inside: this runs from the top of the file, before later module constants exist
  const PLAN = [
    ["Excavation & PCC", 10, -40, 100],
    ["Footings & plinth beam", 14, -30, 100],
    ["Ground floor columns & slab", 18, -16, 70],
    ["First floor columns & slab", 18, 2, 0],
    ["Blockwork — ground floor", 12, 10, 0],
    ["Second floor columns & slab", 18, 20, 0],
  ];
  const projects = (await call("GET", "/projects?limit=100")).items;
  for (const p of projects) {
    const sched = await call("GET", `/projects/${p.id}/schedule`);
    if (sched.tasks.length > 0) continue;
    let prev = null;
    for (const [title, durationDays, startOffset, progress] of PLAN) {
      const t = await call("POST", `/projects/${p.id}/tasks`, { title, durationDays, plannedStart: day(startOffset) });
      if (prev) await call("POST", `/projects/${p.id}/dependencies`, { predecessorId: prev.id, successorId: t.id });
      if (progress > 0) await call("PATCH", `/tasks/${t.id}/progress`, { progressPct: progress });
      prev = t;
    }
    console.log(`  Schedule added for ${p.name}.`);
  }
}

/** Make the team match DEMO_USERS: add who is missing, fix roles and sites, switch off the rest. */
async function syncTeam() {
  const projects = (await call("GET", "/projects?limit=100")).items;
  const byName = Object.fromEntries(projects.map((p) => [p.name, p.id]));
  const siteNames = [
    "Shree Residency — Tower B", "Galaxy Business Park — Phase 1",
    "Kaveri Villas (12 units)", "Sai Heights — Wing A",
  ];
  const team = (await call("GET", "/team")).items;
  let added = 0, changed = 0, off = 0;

  for (const u of DEMO_USERS.slice(1)) {
    const projectIds = u.sites.map((i) => byName[siteNames[i]]).filter(Boolean);
    const m = team.find((x) => x.email === u.email);
    if (!m) {
      await call("POST", "/team", { name: u.name, email: u.email, password: DEMO_PASSWORD, role: u.role, projectIds });
      added++;
      continue;
    }
    if (m.role !== u.role || !m.active) {
      await call("PATCH", `/team/${m.userId}`, { role: u.role, active: true });
      changed++;
    }
    const have = m.projects.map((p) => p.id).sort().join();
    if (have !== [...projectIds].sort().join()) {
      await call("PUT", `/team/${m.userId}/projects`, { projectIds });
      changed++;
    }
  }
  for (const m of team) {
    if (m.active && !DEMO_USERS.some((u) => u.email === m.email)) {
      await call("PATCH", `/team/${m.userId}`, { active: false });
      off++;
    }
  }
  console.log(`  Team: ${added} added, ${changed} updated, ${off} switched off.`);

  // each engineer has one small expense waiting for their Project Manager
  const ownerToken = token;
  for (const [email, [description, amount]] of Object.entries(ENGINEER_EXPENSES)) {
    token = (await call("POST", "/auth/login", { email, password: DEMO_PASSWORD })).accessToken;
    const mine = (await call("GET", "/expenses")).items;
    if (mine.length === 0) {
      const projectId = (await call("GET", "/me")).projects[0]?.id;
      if (projectId) await call("POST", "/expenses", { projectId, description, amount, costCode: "CC-SITE" });
    }
  }
  token = ownerToken;
}

function printLogins() {
  console.log(`\nDemo logins (password for all: ${DEMO_PASSWORD})`);
  for (const u of DEMO_USERS) console.log(`  ${u.label.padEnd(16)} ${u.email}`);
  console.log("\nOpen http://localhost:3000 and sign in with any of these.\n");
}
