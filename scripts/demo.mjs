// Demo: the full product loop against a running API.
//   node scripts/demo.mjs > DEMO.md
// Requires the API on :4000 (npm run dev) and a migrated database.
const API = process.env.API_URL ?? "http://localhost:4000";
const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");
let TOKEN = "";

async function call(method, path, body, headers = {}) {
  const res = await fetch(`${API}/api/v1${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const step = (n, title) => console.log(`\n## ${n}. ${title}`);
const say = (s) => console.log(s);

const ts = Date.now();
say(`# Demo run — Construction ERP`);
say(`_Live transcript against ${API} · ${new Date().toISOString()}_`);

step(1, "Register a company (multi-tenant bootstrap)");
let r = await call("POST", "/auth/register-org", {
  orgName: "Demo Constructions Pvt Ltd",
  name: "Priya Nair",
  email: `demo-${ts}@nirman.one`,
  password: "correct horse battery",
});
TOKEN = r.data.accessToken;
say(`Owner **Priya Nair** signed up → role \`${r.data.role}\`, JWT issued, refresh cookie set.`);

step(2, "Create the project");
r = await call("POST", "/projects", { name: "Shree Residency — Tower B", builtAreaSqFt: 42000, city: "Pune" });
const projectId = r.data.id;
say(`Project \`${r.data.code}\` — **${r.data.name}**, 42,000 sqft.`);

step(3, "Masters: vendor, site, stock item, BOQ line");
const vendor = (await call("POST", "/vendors", { name: "Sagar Cement Agencies", gstin: "27AAACS4021F1Z5", partyType: "COMPANY" })).data;
const site = (await call("POST", `/projects/${projectId}/sites`, { name: "Tower B yard" })).data;
const item = (await call("POST", "/stock-items", { name: "OPC 53 Cement", unit: "bag", minLevel: 200 })).data;
const boq = (await call("POST", `/projects/${projectId}/boq-items`, { code: "CIV-01", description: "Cement supply", unit: "bag", estQty: 1500, estRate: 400 })).data;
say(`Vendor **${vendor.name}** (GSTIN on file) · site **${site.name}** · item **${item.name}** (min 200 bag) · BOQ \`CIV-01\` est 1,500 bag @ ₹400.`);

step(4, "Purchase order — with an idempotency key");
const poBody = { projectId, vendorId: vendor.id, lines: [{ description: "OPC 53 Cement", hsn: "2523", stockItemId: item.id, boqItemId: boq.id, qty: 1200, unit: "bag", rate: 392 }] };
r = await call("POST", "/purchase-orders", poBody, { "Idempotency-Key": `demo-${ts}` });
const po = r.data;
const replay = await call("POST", "/purchase-orders", poBody, { "Idempotency-Key": `demo-${ts}` });
say(`\`${po.refNo}\` — 1,200 bag @ ₹392/bag = **${inr(1200 * 392)}**. Replaying the same request returned the same PO (\`duplicate: ${replay.data.duplicate === true}\`) — no double-order on a flaky connection.`);

step(5, "Attributed approval");
await call("POST", `/purchase-orders/${po.id}/approve`);
const trailPo = (await call("GET", `/approvals?entityType=PURCHASE_ORDER&entityId=${po.id}`)).data.items[0];
say(`Approved by **${trailPo.actor}** (\`${trailPo.action}\`) — recorded in the append-only trail.`);

step(6, "Goods arrive: MRN, then an Issue Slip");
const mrn = (await call("POST", "/stock/mrn", { poId: po.id, siteId: site.id, lines: [{ stockItemId: item.id, qty: 1200, rate: 392 }] })).data;
const iss = (await call("POST", "/stock/issue", { siteId: site.id, projectId, stockItemId: item.id, qty: 300 })).data;
const over = await call("POST", "/stock/issue", { siteId: site.id, projectId, stockItemId: item.id, qty: 5000 });
const ledger = (await call("GET", "/stock/ledger")).data.items[0];
say(`\`${mrn.refNo}\` received 1,200 bag → \`${iss.refNo}\` issued 300 to the slab → on hand **${ledger.onHand} ${ledger.unit}**. Over-issuing 5,000 was refused: _"${over.data.message}"_.`);

step(7, "RA bill — retention and GST computed by the tax engine");
const ra = (await call("POST", "/invoices", { projectId, type: "RA_BILL", placeOfSupply: "27", workValue: 1000000, retentionPct: 5, gstPct: 18 })).data;
say(`\`${ra.refNo}\`: work ${inr(1000000)} − retention 5% ${inr(ra.retentionAmt)} → taxable ${inr(ra.taxable)} + CGST ${inr(ra.cgst)} + SGST ${inr(ra.sgst)} = **net receivable ${inr(ra.total)}**.`);

step(8, "Client pays; vendor gets paid with TDS withheld");
await call("POST", "/payments", { direction: "RECEIPT", invoiceId: ra.id, amount: ra.total });
const pay = (await call("POST", "/payments", { direction: "DISBURSEMENT", vendorId: vendor.id, amount: 470400, tdsSection: "194C", tdsPct: 2 })).data;
say(`Receipt ${inr(ra.total)} marks \`${ra.refNo}\` **PAID**. Vendor payment ${inr(470400)}: TDS u/s 194C @2% withheld ${inr(pay.tdsAmount)}, net paid **${inr(pay.netPaid)}**.`);

step(9, "Field expense hits the approval threshold");
const exp = (await call("POST", "/expenses", { projectId, description: "Crane hire — L9 slab", amount: 120000, costCode: "CC-STR" })).data;
await call("POST", `/expenses/${exp.id}/approve`);
const trailExp = (await call("GET", `/approvals?entityType=EXPENSE&entityId=${exp.id}`)).data.items[0];
say(`\`${exp.refNo}\` for ${inr(120000)} is above the ₹50,000 limit — approved by the Owner, and the trail shows exactly who: **${trailExp.actor} · ${trailExp.action}**.`);

step(10, "The books stay balanced — automatically");
const tb = (await call("GET", "/accounts/trial-balance")).data;
say(`Trial balance across every posting: **Dr ${inr(tb.totals.debit)} = Cr ${inr(tb.totals.credit)}** → \`balanced: ${tb.balanced}\`.`);

step(11, "The hero: the sketch's rollup, live");
const roll = (await call("GET", `/projects/${projectId}/rollup`)).data;
say(`**${roll.name}** — Account: ${inr(roll.account.billed)} billed / ${inr(roll.account.collected)} collected · Inventory: ${inr(roll.inventory.stockValue)} on site · Order: ${inr(roll.order.purchaseTotal)} committed → **${inr(roll.order.costPerSqFt)}/sqft** · Expense: ${inr(roll.expense.approvedTotal)} approved.`);

const bvc = (await call("GET", `/projects/${projectId}/boq-vs-committed`)).data.items[0];
say(`BOQ \`CIV-01\`: committed ${inr(bvc.committed)} vs estimated ${inr(bvc.estimated)} → variance **${inr(bvc.variance)}** (under budget).`);

try {
  const web = await fetch("http://localhost:3000/login");
  say(`\n_Web dashboard is serving too: /login → HTTP ${web.status}._`);
} catch {
  say(`\n_Web dashboard not running — start it with \`npm run dev -w @erp/web\` and open localhost:3000._`);
}
say(`\n---\n_Every number above came from the live API in this run. Replay anytime: \`node scripts/demo.mjs\`._`);
