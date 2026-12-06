# Demo run — Construction ERP
_Live transcript against http://localhost:4000 · 2026-07-19T21:30:56.253Z_

## 1. Register a company (multi-tenant bootstrap)
Owner **Priya Nair** signed up → role `OWNER_ADMIN`, JWT issued, refresh cookie set.

## 2. Create the project
Project `PRJ-2026-0001` — **Shree Residency — Tower B**, 42,000 sqft.

## 3. Masters: vendor, site, stock item, BOQ line
Vendor **Sagar Cement Agencies** (GSTIN on file) · site **Tower B yard** · item **OPC 53 Cement** (min 200 bag) · BOQ `CIV-01` est 1,500 bag @ ₹400.

## 4. Purchase order — with an idempotency key
`PO-2026-0001` — 1,200 bag @ ₹392/bag = **₹4,70,400**. Replaying the same request returned the same PO (`duplicate: true`) — no double-order on a flaky connection.

## 5. Attributed approval
Approved by **Priya Nair** (`APPROVED`) — recorded in the append-only trail.

## 6. Goods arrive: MRN, then an Issue Slip
`MRN-2026-0001` received 1,200 bag → `ISS-2026-0001` issued 300 to the slab → on hand **900 bag**. Over-issuing 5,000 was refused: _"Insufficient stock: on hand 900.000"_.

## 7. RA bill — retention and GST computed by the tax engine
`RA-2026-0001`: work ₹10,00,000 − retention 5% ₹50,000 → taxable ₹9,50,000 + CGST ₹85,500 + SGST ₹85,500 = **net receivable ₹11,21,000**.

## 8. Client pays; vendor gets paid with TDS withheld
Receipt ₹11,21,000 marks `RA-2026-0001` **PAID**. Vendor payment ₹4,70,400: TDS u/s 194C @2% withheld ₹9,408, net paid **₹4,60,992**.

## 9. Field expense hits the approval threshold
`EXP-2026-0001` for ₹1,20,000 is above the ₹50,000 limit — approved by the Owner, and the trail shows exactly who: **Priya Nair · APPROVED**.

## 10. The books stay balanced — automatically
Trial balance across every posting: **Dr ₹28,82,400 = Cr ₹28,82,400** → `balanced: true`.

## 11. The hero: the sketch's rollup, live
**Shree Residency — Tower B** — Account: ₹11,21,000 billed / ₹11,21,000 collected · Inventory: ₹3,52,800 on site · Order: ₹4,70,400 committed → **₹11/sqft** · Expense: ₹1,20,000 approved.
BOQ `CIV-01`: committed ₹4,70,400 vs estimated ₹6,00,000 → variance **₹-1,29,600** (under budget).

_Web dashboard is serving too: /login → HTTP 200._

---
_Every number above came from the live API in this run. Replay anytime: `node scripts/demo.mjs`._
