/**
 * Fills YOUR company with realistic data so the dashboard has something in it.
 *
 *   node scripts/seed-my-company.mjs your@email.com yourpassword
 *
 * Unlike `npm run demo` — which registers a brand-new company each time and
 * therefore lands in a different tenant — this signs in as you and creates
 * everything inside the company you are already looking at.
 */
const API = process.env.API_URL ?? "http://localhost:4000";
const [email, password] = process.argv.slice(2);

if (!email || !password) {
  console.error("\nUsage:  node scripts/seed-my-company.mjs your@email.com yourpassword\n");
  process.exit(1);
}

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
    throw new Error(`${path} → ${data.message ?? res.status}`);
  }
  return data;
}

const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");

try {
  const auth = await call("POST", "/auth/login", { email, password });
  token = auth.accessToken;
  console.log(`Signed in as ${email} (${auth.role}).`);

  const project = await call("POST", "/projects", {
    name: "Shree Residency — Tower B",
    clientName: "Mehta Developers",
    city: "Pune",
    builtAreaSqFt: 42000,
    contractValue: 92000000,
  });
  console.log(`Project ${project.code} created — 42,000 sqft.`);

  const vendor = await call("POST", "/vendors", {
    name: "Sagar Cement Agencies",
    gstin: "27AAACS4021F1Z5",
    partyType: "COMPANY",
  });
  const site = await call("POST", `/projects/${project.id}/sites`, { name: "Tower B yard" });
  const cement = await call("POST", "/stock-items", {
    name: "OPC 53 Cement", unit: "bag", minLevel: 200,
  });
  const steel = await call("POST", "/stock-items", {
    name: "TMT Fe550 — 12 mm", unit: "MT", minLevel: 4,
  });

  const po = await call("POST", "/purchase-orders", {
    projectId: project.id,
    vendorId: vendor.id,
    lines: [
      { description: "OPC 53 Cement", hsn: "2523", stockItemId: cement.id,
        qty: 1200, unit: "bag", rate: 392, gstPct: 28 },
      { description: "TMT Fe550 — 12 mm", hsn: "7214", stockItemId: steel.id,
        qty: 18.5, unit: "MT", rate: 56400, gstPct: 18 },
    ],
  });
  await call("POST", `/purchase-orders/${po.id}/approve`);
  console.log(`${po.refNo} raised and approved.`);

  const mrn = await call("POST", "/stock/mrn", {
    poId: po.id,
    siteId: site.id,
    lines: [
      { stockItemId: cement.id, qty: 1200, rate: 392 },
      { stockItemId: steel.id, qty: 18.5, rate: 56400 },
    ],
  });
  const issue = await call("POST", "/stock/issue", {
    siteId: site.id, projectId: project.id, stockItemId: cement.id, qty: 300,
  });
  console.log(`${mrn.refNo} received, ${issue.refNo} issued to the slab.`);

  const bill = await call("POST", "/invoices", {
    projectId: project.id, type: "RA_BILL", placeOfSupply: "27",
    workValue: 1000000, retentionPct: 5, gstPct: 18,
  });
  console.log(
    `${bill.refNo}: retention ${inr(bill.retentionAmt)} withheld, ` +
    `net receivable ${inr(bill.total)}.`,
  );

  await call("POST", "/expenses", {
    projectId: project.id, description: "Diesel — JCB & mixer",
    amount: 18600, costCode: "CC-SITE",
  });
  await call("POST", "/expenses", {
    projectId: project.id, description: "Crane hire — L9 slab",
    amount: 120000, costCode: "CC-STR",
  });
  console.log("Two expenses added — one above the ₹50,000 owner-approval limit.");

  const roll = await call("GET", `/projects/${project.id}/rollup`);
  console.log(
    `\nDashboard now reads: ${inr(roll.order.purchaseTotal)} committed → ` +
    `${inr(roll.order.costPerSqFt)}/sqft · ${inr(roll.inventory.stockValue)} stock on site · ` +
    `${inr(roll.account.billed)} billed · ${roll.expense.pendingCount} expense(s) awaiting approval.`,
  );
  console.log("\nRefresh the browser.");
} catch (err) {
  console.error(`\n${err.message}\n`);
  console.error("Check that the API is running (npm run dev) and the email/password are right.");
  process.exit(1);
}
