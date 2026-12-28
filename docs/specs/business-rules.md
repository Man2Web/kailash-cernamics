# Tiles & sanitary business rules

These rules make the product exclusive to this trade. Every rule needs a unit test.

## No finance except quotations (client decision, Dec 2026)
- Only quotations carry amounts, with the price lists and MRP they are made from. Sales orders, dispatch, returns,
  purchase orders, GRNs, stock, reports and the dashboard show goods only: boxes, pieces, units and sq ft.
- Not part of the app: sales and purchase invoices, credit and debit notes, receipts, payments, outstanding, cheque
  register, credit limits, brand schemes, breakage claims, influencer payouts, stock value and cost, e-invoice,
  e-way bill and Tally sync. GST invoices and e-way bills are made outside the app before a truck leaves.
- This is enforced in the API, not only the menus: the finance modules cannot be switched on in Settings, their
  permissions are taken from every login, their routes answer 403, and `MoneyInterceptor` drops amount fields from
  every other route. Records made earlier stay in the database.
- The old code is kept behind the `FINANCE_MODULES=on` environment variable, which the finance tests use. The sections
  below marked (finance) describe that code.

## Sales order: reserve or dispatch
- An order has a customer, items and quantities. It has no rate, discount, GST or total and needs no approval. Made from
  a quotation, it takes the items; the amounts stay on the quotation.
- Saving it goes one of two ways (or stays a draft):
  - Reserve: every line is held for the customer from one batch (RESERVED). Nothing leaves.
  - Dispatch: the same, and a delivery challan goes on the godown's dispatch list.
- A reserved order can go to dispatch later, in full or in part; what is left out stays reserved.
- Stock goes down when the godown marks the challan as sent (vehicle and driver), not before: one RESERVED and one
  SALEABLE row per line, refType CHALLAN. A challan can be sent once.
- Order stages: Draft → Reserved → To dispatch → Part dispatched → Dispatched → Delivered, or Cancelled. They are worked
  out from the order's lines and its challans, not typed.
- Cancelling a challan that has not left keeps the goods reserved; cancelling a sent one brings the stock back as
  reserved. A delivered challan, or one with returns, cannot be cancelled. Cancelling an order takes its waiting challans
  off the list and frees the stock.
- Returns are made against a delivery (or an older invoice): goods only, never more than was sent.
- Goods billed on an older invoice left the stock with that invoice, so their challan only records the vehicle and
  the proof of delivery.

## Units and conversion
Tiles are stored in pieces and shown as boxes + loose pieces + sq ft.
With pcs_per_box = P and sqft_per_box = A:

    boxes = ceil( required_sqft × (1 + wastage%) / A )

- Display any piece count as `B box + L pcs` where B = floor(pcs / P), L = pcs mod P.
  Example: "12 box + 3 pcs (155.0 sq ft)".
- Sale price may be entered per sq ft or per box; convert and store per-piece rate in paise.
- Round up to full boxes by default; loose pieces only when product.allow_loose_sale = true.
- Sanitary, CP fittings and accessories use simple units (nos, set).
- 1 sq m = 10.7639 sq ft. Keep this constant in packages/shared only.

## Shade, caliber and grade
- Every tile GRN line must capture batch_no, shade_code, caliber and grade before stock posts.
- Opening stock (Inventory → Opening stock, or the Excel import) needs shade_code and caliber for tiles; batch_no may be blank, and the batch is then named `<shade>-<caliber>` (e.g. S1-C2). Each batch is loaded once per godown; later corrections go through a stock adjustment.
- A sales order line reserves from ONE batch. If one batch cannot fill it, show available batches with
  quantity and let the user split the line or choose another product.
- Warn on invoice/challan when a customer site receives a different shade than an earlier delivery.
- Stock reports split by shade so slow-moving shades are visible.

## Stock types and breakage
- Stock types: SALEABLE, DISPLAY (showroom), DAMAGED, RESERVED. Available = SALEABLE − RESERVED.
- Breakage entry records stage (receipt, godown, transit, customer return), qty, reason, photos,
  and moves stock to DAMAGED.
- Damaged stock can be sold on the CLEARANCE price list, or written off with approval.

## Room-wise quotation
- Room: length, width, optional height. Floor area = L × W.
  Wall area = 2 × (L + W) × H − door/window deductions entered by the user.
- Each room can have several areas (floor, wall, skirting, highlighter), each with its own product and
  wastage % (defaults: 5% floor, 8% wall; editable in Settings).
- Quote shows per room: area, boxes, rate, amount; then totals, GST, transport and loading charges.
- Output: branded PDF with product images; share via WhatsApp link and email.
- One click converts quote → sales order with its items; the prices stay on the quote. Validity days and revision history (Rev 1, 2…).

## Adding missing records in place
- A missing customer, supplier, site, influencer, product, godown or rack is added from the search box of the
  document being typed ("+ New …"), not by leaving it. The record goes through its normal create endpoint, so
  validation, permission and audit log are the same as on its own page.
- The search box lists nothing until something is typed, then only what matches. "+ New …" is offered when nothing
  matches; when there are only close matches ("Ravi" and "Ravi Kumar"), pressing Enter offers it under them.
- Who may add: customers, sites, influencers — party.write (Super Admin, Branch manager, Sales counter);
  suppliers — party.write; products — catalogue.write (Super Admin, Branch manager); godowns, racks —
  org.write (Super Admin).
- A walk-in customer needs only a name; phone, GSTIN and address are optional. Before saving, the form warns
  if the phone (last 10 digits) or GSTIN is already saved and offers that customer instead. Phone search
  ignores spaces and dashes.

## Pricing, credit and approvals
- Price comes from the customer's segment price list.
- (finance) An invoice beyond the credit limit, or with invoices past credit_days, is held for approval.
- Customer hold: when a customer asks us to keep reserved goods, the order
  records what they said and for how many days from the order date. Sold details lists reserved lines with
  days left; an expired hold is only flagged (overdue first), it does not release the stock.
- (finance) Outstanding = ERP invoices − receipts, cross-checked with latest Tally ledger snapshot.
- Influencer (architect, plumber…) tagged on quotes and orders. (finance) Commission accrues only when the invoice is
  fully paid.

## Purchase and landed cost
- A PO lists products and quantities only. A GRN against it records truck/container and what was received.
- GRN screens show no prices (client decision). A line's rate is taken from its PO line, otherwise the product's
  last purchase rate (last posted GRN, then last PO); it still drives batch landed cost.
- (finance) Freight and charges make a landed cost, allocated to lines by value or weight (setting) and stored on the batch.
- (finance) Brand schemes: purchase targets per period with slab rebates; expected rebate on dashboard.

## GST and documents
(finance, except that quotations work out GST the same way)
- Intra-state: CGST + SGST; inter-state: IGST; decided by branch state vs place of supply.
- E-invoice (IRN + QR) and e-way bill through a GSP API when applicable; store IRN, ack no, e-way no.
- Number series per branch per financial year (e.g. KC/VLR/25-26/0001). Never reuse a cancelled number.
- Posted invoices are never edited: cancel (and cancel IRN within the allowed window) and re-issue.
