# Changelog

## [Unreleased]

### Clean start before go-live, and a stock person login

- `scripts/clear-entries.ts` deletes everything that was entered (documents, stock, CRM, attendance, products, price lists, customers and suppliers) and keeps logins, employees, roles, branch, godowns, racks, settings and the audit log. Document numbers start again from 1. It only counts unless it is confirmed, and refuses if anything was entered since the count. Take a database backup first.
- The staff list created on deploy can give a person the Godown role (stock, goods receipts, transfers, counts, breakage and dispatch) instead of Sales counter.

### Search boxes stay closed until you type

- Clicking a search box (product, customer, supplier, brand, vehicle…) no longer opens a list. It opens once something is typed and shows only what matches.
- "+ New …" shows only when nothing matches. When there are close matches but not the one you want, press Enter and it is offered under them.
- The second line of each result shows what it was matched on (a tile's series, a customer's city or GSTIN…), so every result makes sense.
- Deleting a letter or typing on no longer closes and reopens the list.
- Short lists of choices (stock type, godown, rack, shade, status, filters) still open on a click.
- Fixed: the "Assigned to" box on a lead showed every user whatever was typed, and went blank after picking one.

### Sales orders go to Reserve or Dispatch; no finance except quotations

**Sales orders**
- A sales order has only the customer, items and quantities: no rate, discount, GST or total, and no discount or credit approval.
- Two buttons save it: **Reserve** holds the stock for the customer; **Dispatch** also puts it on the godown's dispatch list. "Save draft" (Ctrl+S) is still there.
- A reserved order can go to dispatch later with "Send to dispatch" (on the order, or from Sold details), in full or in part. What is left out stays reserved.
- Each order shows its stage (Draft, Reserved, To dispatch, Part dispatched, Dispatched, Delivered, Cancelled) and, per item, how much is ordered, reserved, waiting to go and sent. The list filters by stage.
- "Convert to order" on a quotation copies the items. The amounts stay on the quotation.

**Dispatch**
- The godown opens the challan and presses "Mark as sent" with the vehicle and driver. Stock goes down at that moment. "Delivered", with or without a photo, works as before.
- A challan that has not left can be cancelled and the goods stay reserved. Cancelling a sent one brings the stock back.
- Goods billed on an invoice before this change and not delivered yet are still listed, with "Challan for an old invoice".

**Returns**
- A return is made against a delivery and records goods only. Good boxes go back to the racks they left from, damaged ones to damaged stock. No credit note.

**Not in the app any more**
- Sales and purchase invoices, credit and debit notes, receipts, payments, outstanding, cheque register, credit limits, brand schemes, breakage claims, influencer payouts, Tally sync, e-invoice and e-way bill. Rates, freight and totals on purchase orders and goods receipts, stock value, cost and money reports. GST invoices and e-way bills must be made outside the app.
- Quotations, price lists and MRP are unchanged.
- The dashboard and sales reports count orders and boxes sent.
- Records made earlier are kept in the database but not shown.

**Fixes**
- Pressing Enter in a search box and moving on quickly no longer opens its list again.

**Upgrade notes**
- One migration, `order_reserve_or_dispatch`. It adds columns and indexes, moves orders that were waiting for a discount or credit approval back to draft, and closes those requests.
- `FINANCE_MODULES` must be empty or unset in production. "on" brings the old finance modules back.

### No more browser suggestions of old entries in form boxes
- Boxes like SKU, product name, customer name, phone or address no longer pop up what was typed in them before (e.g. an old SKU "MANOJ-BH-6733" under a new product's SKU). The app's own search lists are unchanged.
- Sign-in still works with saved passwords: the login and change-password boxes keep telling the browser what they are, and a new user's password box never fills in your own saved password.

### Client requirements (December list)

**Purchase**
- Purchase → Shipment status: enter a load when it leaves the factory, with supplier, mode (train, ship or road), wagon/vehicle no., LR no., invoice no., expected date and the items and boxes loaded. Move it through Departed factory → In transit → Reached Chennai → Reached Vellore. The list shows the supplier and total boxes. Opening a load shows its items, and "Items on the way" adds up everything still in transit by item, so sales staff can take orders against it. "Receive goods (GRN)" fills the GRN from the load; posting the GRN marks the load Received, and cancelling the GRN reopens it.
- Purchase → GRN date-wise report: total boxes received per day (expand a day to see its designs) and totals by design, for a period, with an optional supplier filter. Exports to Excel.
- Purchase menu order now follows the client's list. Breakage claims is no longer in the menu (the page still works), and Catalogue is renamed Masters.

**Sales**
- Search any to any: every sales list (quotations, orders, invoices, dispatch, returns) and Sold details has Mobile, Location, Customer name and Item boxes that narrow the list together. The main search box also matches mobile, city, address, delivery site and the items on the document. A mobile typed with spaces still matches.
- Dispatch details opens on a Dispatch summary: items and boxes in each state (tap one to list those items), boxes sent per day with trips and vehicles, and the customers still waiting for goods. "Sold items" is renamed Dispatch status.
- Returns put good goods back on the racks they were billed from, not as loose stock. Damaged returns go to damaged stock as before.

**CRM**
- CRM → Customer walk-ins: who visited, when, what they asked for, location, who attended them, quotation status, stage and next follow-up.
- Follow-ups show "Quotation pending" or "Quotation taken" (with a link to the quotation) and can be filtered by it.
- Customers have a type: Engineer, Architect, Builder, Contractor, Interior designer, Home owner or Other. It appears on the customer form and quick-add, as a list column and filter, and in the Excel export. Price lists still follow Segment.

**Reports**
- Sales in boxes by employee, day, month, year (April–March), warehouse and brand. Tiles count in boxes and sanitary items in units, with sq ft and taxable value. Employee, warehouse and brand filters work with any grouping.
- Quotations, sales orders and invoices now record the salesperson, so sales by employee are filled in. Older invoices count for the user who billed them.

**Upgrade notes**
- Two migrations: `shipment_status` (new shipment tables, `grn.shipmentId`) and `customer_type` (a nullable column on party).
- New permissions `shipment.read` and `shipment.write`. The seed grants them to the default roles. Users on custom access need them ticked by hand.

### Add a missing customer, product, godown… without leaving the page
- Every search box for a customer, supplier, product, influencer, customer site, godown or rack now ends its list with "+ New …" (e.g. + New customer "Ravi"). Click it, or press Enter when nothing matches, and a short form opens on top of the page, started with what was typed (a phone number goes into Phone, anything else into Name). Save (Ctrl+S) picks the new record into the box; nothing already typed on the page is lost and the page's own form is not saved.
- Walk-in customer on a quotation, sales order or invoice: Name, Phone, Segment, City, GSTIN (fills the state), State and Address. If that phone or GSTIN is already saved, the form says "Already saved as …" with a button to use that customer instead. Credit terms stay on the customer's page.
- Sales documents can also add a customer's site (beside Site) and an influencer; purchase documents (PO, GRN, purchase invoice, debit note, breakage claims, payments) a supplier.
- Product boxes (sales lines, quote areas, purchase lines, Opening stock, transfers, adjustments, breakage, samples, display boards, price lists) open the full product form in a side panel, since tiles need size, pieces and sq ft per box, HSN and GST.
- Godown and rack boxes (Opening stock, GRN, transfers, adjustments, counts…) add a godown or rack in place.
- The option only shows to people allowed to add that record, and the API checks the same permission: customers, sites and influencers — Super Admin, Branch manager, Sales counter; suppliers and products — Super Admin, Branch manager; godowns and racks — Super Admin. Others see "No … found. Ask a manager to add it."
- Customer search by phone now ignores spaces and dashes: "9876543210" finds a customer saved as "98765 43210" (and the other way round).
- Boxes that only look things up (Stock details' godown filter, Labels & scan) don't offer "+ New …".

### Search lists no longer cut off in line grids
- The suggestion list under a search box (product, customer, supplier, godown, rack, shade / batch…) now opens in a layer above the page, so it shows in full inside line grids (stock adjustment, transfer, purchase order, GRN, purchase invoice, debit note), cards and dialogs. Before, a grid with only a line or two showed just a sliver of it.
- The list opens upwards when there's no room below, stays on screen on a phone, and grows to fit long names (e.g. "Shade S1A · KJ26140 · Cal C3 — 53 box available") instead of cutting them at the box's width.
- Escape inside a dialog now closes only the open list, not the whole dialog.

### Inventory — Opening stock
- Inventory → Opening stock: type in the stock the shop already had, one godown at a time. Each line: product, rack, shade, caliber, grade, batch no. (optional), boxes + loose pcs and cost per box (only for users who see costs). Enter on the last box adds the next line; Ctrl+S saves; unsaved lines are kept if the page reloads.
- Saving runs the same checks as the Excel opening stock import and posts through the stock ledger with an audit row. If any line has a problem, nothing is saved and the reason shows on that line (e.g. the same shade was already loaded into that godown).
- A tile's batch no. may be left blank (old stock often has none): the batch is named from shade and caliber, e.g. S1-C2. This also applies to the Excel import.
- "Loaded so far" lists every opening stock row with shade, batch, godown / rack, quantity, cost per box and who entered it; search, godown filter, columns and Excel export.
- Godown missing? The page links to Settings → Branches & godowns, which now opens on the Godowns tab. The Stock ledger can filter by Opening stock, and the go-live checklist points to the new page.
- Only users who can adjust stock (Super Admin, Branch manager) see the page.

### Catalogue — sizes in feet or mm
- Each size is typed and shown in feet ("2x4 ft") or mm ("800x1600 mm"): pick Feet or mm on the size form, then type length and width in that unit. Thickness stays in mm. Sizes are still stored in mm, so stock, boxes and sq ft are unchanged.
- Sizes already named the old mm way ("600x1200") are renamed once to feet ("2x4 ft"); each rename is in the audit log. A size can be switched to mm later on its edit form, and a name filled in from the size follows it.
- Product form: a Feet / mm toggle beside Size. It starts at the chosen size's unit; typing "2x4" (feet) or "600x1200" (mm) finds the same tile even when it's saved in the other unit, or saves a new size in the unit typed. A unit written in the box ("600x1200 mm") wins over the toggle.
- The same tile can't be saved twice (in either unit, or either way round); the message names the size it's already saved as. A different thickness is a different size.
- Size master list shows Length and Width in each size's own unit, with a Unit column and filter.
- Excel product import: the size column takes feet or mm, with an optional size_unit column (ft / mm); a size already saved in either unit is used as it is.

### Phone and tablet layout
- On a phone every list page shows one card per record instead of a sideways-scrolling table: the name (or product) as the heading, the row's actions at the top right, and only the fields that have a value. Tapping a card opens it as before. Search, filters (two per line), column chooser, Excel export and paging all stay; a Sort picker replaces tapping column headings.
- New quotation on a phone: the room header and the rate / discount row no longer push the page wider than the screen; Remove room shows as a bin icon.
- Tablet held upright (768–1023 px wide): the menu starts folded so lists get the full width, folds again after picking a page, and ☰ opens it. Turned sideways, the menu is pinned as on a desktop.
- Page headings no longer cut off when there are several buttons beside them; the buttons move to the next line. The top bar search shows a short "Search…" on phones.
- Checked every page at phone (375 px) and tablet (768 px) width: nothing runs off the screen. Item-line tables on GRN, PO, sales order and invoice forms still scroll sideways inside their card.

### Catalogue — separate masters and add options
- Catalogue menu: Product master, Add product, Size master, Add size, Series master, Add series. Each Add option opens its form straight away and returns to its master after saving. Brands & masters keeps brands, categories, finishes and colours.
- The menu highlights only the closest match (Add product, not also Product master).

### Purchase — GRN entry
- GRN header in receiving order: date, supplier, invoice no, LR no, truck no, container no and total qty in invoice (boxes), plus a default warehouse.
- Item lines show S.no, product name, product code, batch (shade/caliber/grade for tiles), rack, qty in box and qty in pcs (linked by pieces per box), warehouse and damaged pcs, with a totals row and Add line (also Enter on the last field).
- No prices on GRN screens (new, view, list) for any user. A line without a rate is costed by the API from its PO line, otherwise the product's last purchase rate, so batch landed cost still includes freight.
- Each line can be received into its own warehouse; its stock, damaged stock and receipt breakage post there. The rack list follows the line's warehouse.
- Boxes received are checked against the invoice quantity; a mismatch asks for confirmation before posting and shows on the GRN.

### Inventory — Check stock
- Check stock (Inventory → Check stock): pick brand, then size (only the sizes that brand comes in), then product, and see available stock (saleable / reserved / showroom / damaged), each batch with shade, caliber, grade and where it lies (warehouse · rack), and breakages (damaged now, total broken, latest entries with stage and reason). Phone friendly; no prices.

### Sales — Sold details and customer hold
- Sales orders carry a customer hold: what the customer asked (e.g. hold, site not ready) and for how many days from the order date. Set it on the order form, or add/edit it later on the order page or from Sold details.
- Sales → Sold details lists every line of a confirmed order whose stock is still reserved: sold on, order, customer and phone, product and code, batch/shade, quantity held, warehouse, description, hold days, hold until and days left. Overdue holds come first in red; search, hold and brand filters, column chooser and Excel export. No prices.

### Sales — Dispatch details
- "Challans & dispatch" is now "Dispatch details" (menu, page, module switch and permission picker).
- Its default view lists everything sold on posted invoices, item by item: date, invoice, customer and phone (and site), product and code, batch/shade, qty sold, qty dispatched, challan(s), vehicle, driver, sent and delivered dates, and a status (Not dispatched, Challan ready, Part dispatched, Dispatched, Delivered). Status and period filters; search by customer, phone, invoice, product, challan or vehicle (spaces ignored); column chooser and Excel export. No prices. The challan list stays as a second tab.

### Inventory — Stock details
- "Stock" is now "Stock details". Filters for brand, category, size, warehouse and stock status (in stock, out of stock, low stock, has damaged, has reserved); sort by product A–Z or Z–A, most or least stock (boxes for tiles, units for the rest) or brand A–Z.
- Totals for the filtered stock at the top: products (and how many in stock), tile boxes and sq ft, sanitary/other units, low-stock products and damaged stock.
- Brand-wise view: each brand's products, available stock, tiles area, reserved, damaged and low-stock count; clicking a brand shows its products. Brand and category columns added to the product view. No prices.

### Settings — single Vellore branch and Super Admin login
- The branch is now "KAILAS CERAMIX - Vellore", code VLR (was CBE, Coimbatore). A data migration renames it in place, so all its stock, documents and number series stay. New numbers read KC/VLR/26-27/…; numbers already issued keep CBE.
- The demo Tiruppur branch is no longer seeded; the migration retires it where it exists (soft delete, history kept).
- The Super Admin signs in as admin@kcvlr.com (the migration moves admin@kailashceramics.com). Its password is unchanged; set the new one in My account.
- Invoice print says "Subject to <branch city> jurisdiction"; new customers default to Vellore.
- Branches can be deleted (Settings → Branches → ⋯ → Delete), by the Super Admin only. Soft delete: the branch, its godowns and racks leave every list and staff lose access, while its invoices, GRNs and stock history stay. Refused while the branch holds stock (including stock in transit) and for the only active branch, which also cannot be switched off. Branch edits refresh the branch switcher straight away.

### Office — staff sign in with their mobile number
- Staff logins use the mobile number as the login name; email is optional (the database column is now nullable). The sign-in page asks for "Mobile number or email". Any format works (98765 43210, +91 98765 43210).
- Each mobile number signs in to one login only: adding or changing a mobile that another login already uses is refused with that login's name.
- New employee with a login: mobile number and password required, email optional. Changing an employee's mobile moves their sign-in to the new number (recorded in the audit log); removing the only way to sign in is refused.
- Attendance scan page: staff not signed in on that phone enter their mobile number and password (the same as the app), and Enter checks in. A wrong password stays on the page with a message and is recorded in login history. The employee ID alone no longer checks anyone in. Staff already signed in on the phone check in with one tap.
- With a single active branch (Vellore), the Branch picker on the employee form and "Branch access" on the user form are hidden; new employees and users get Vellore automatically.
- Users list shows Mobile and Email columns; My account and the sidebar show the mobile number.

### Settings — delete users; staff logins for Vishwa, Mustafa, Priya and Vasudevan
- Settings → Users: each row has a ⋯ menu with Edit and Delete. Deleting a login signs the person out at once and stops sign-in and check-in; their employee record, attendance, invoices and history stay (soft delete), and the employee shows "No login". Their mobile number is free for a new login straight away; their email stays reserved until a new login is given it. Nobody can delete themselves, and only the Super Admin can delete a Super Admin login.
- A redeploy never brings back a deleted login.
- Staff list (apps/api/src/seed/staff.ts): Vishwa, Mustafa, Priya and Vasudevan each get an employee record (next free KC-EMP number) and a Sales counter login by mobile number on the next deploy, once per number, with the first password from the new `STAFF_DEFAULT_PASSWORD` setting (set in Coolify, never in git). They change it in My account.

## [0.2.0] — 2026-10-24 (tile & sanitary inventory)

### Shade & lot control
- Shade lot finder: requirement in sq ft (with wastage), boxes or pieces → lots that can supply the whole order from ONE shade, ranked oldest-first, then exact clear, then a sellable remainder; odd leftovers under two boxes flagged; shade last delivered to the customer/site marked; same size/finish alternatives.
- Shade-wise stock per lot with ageing, site shade history (mixed-shade flag).

### Godown operations
- Blind physical stock counts by godown/rack/brand with phone-friendly count sheet, scan-to-count and variances posted only after approval.
- QR labels for box lots and racks (A4 sheet or 100×50 mm thermal) and a scan lookup (USB scanner or phone camera).
- Inter-branch transfers held IN_TRANSIT at the destination until received; damage and shortage become transit breakage.
- In-transit and samples-out columns, sq m alongside sq ft, load weight on transfers and challans.

### Sanitary, samples & display
- Sanitary/CP colour variants stocked as their own lots from the GRN.
- Samples issued to customers/architects/leads (SAMPLE stock) with return, damage and write-off; overdue tracking with WhatsApp reminders.
- Showroom display boards backed by DISPLAY stock.
- Supplier breakage claims valued at landed cost with settle; breakage rate by supplier/brand.

### Replenishment & analysis
- Reorder planner from 90-day sales speed, lead time (product or brand), safety days, reorder level and open POs, in full boxes, grouped by brand → draft PO per supplier.
- Stock analysis by size, finish, application, brand, category, godown or grade with days of cover.
- Products carry applications (floor, wall, parking, elevation…), lead time and safety days; brands a preferred supplier and lead time.

### Not done yet
- Adding found stock from the count screen (API only); colour picker on GRN edit and PO lines; claim settlement does not raise a debit note; vehicle capacity check.

## [0.1.0] — 2026-10-24 (first build)

### Phase 0 — Foundation
- pnpm + Turborepo monorepo: apps/web (Next.js 15), apps/api (NestJS 11 + worker), packages/shared, prisma.
- Full Prisma schema (~70 tables) from docs/specs/schema.md with the initial migration; embedded Postgres 16 for local dev (`pnpm db:start`).
- Auth: argon2 passwords, 15-min JWT access + rotating refresh token in httpOnly cookies with reuse detection, login rate limit, optional TOTP 2FA, login history.
- Global permission guard, Idempotency-Key on every write, audit log on every mutation, soft delete, branch header.
- Web shell matching Geetha Timbers' look (recoloured): sidebar by module, branch switcher, Ctrl+K search, notifications, light/dark; shared list table (search, filters, column chooser, Excel export, server paging) and keyboard-friendly forms (Enter → next, Ctrl+S, draft autosave).
- Dockerfiles (web, api/worker), docker-compose, GitHub Actions CI, Coolify steps in docs/deploy.md, `/health` on web and `/api/health`.

### Phase 1 — Masters
- Company, branches (GSTIN checksum), godowns, racks, number series, vehicles; users with branch access; roles with permission matrix and discount limits.
- Brands, categories, series, sizes, finishes, colours; products (tile box/sq ft fields, images, sanitary colour variants); segment price lists with price lookup; customers/suppliers with sites and credit terms; influencers.
- Product and party import from the client template with validation preview.

### Phase 2 — Inventory
- Stock ledger service is the only way stock changes; balances per product/batch/godown/rack/stock type kept in the same transaction.
- Stock by product → shade/batch → godown/rack shown as "box + pcs (sq ft)"; ledger drill-down; transfers and display moves; adjustments and write-offs through approval; breakage with photos; low, dead, ageing and stock value reports.

### Phase 3 — Sales
- Room-wise quotation builder (floor/wall/skirting/highlighter, wastage, auto boxes), revisions, validity, WhatsApp share, A4 print.
- Quote → sales order with single-batch reservation and split on shortage; discount and credit approvals.
- Invoices with CGST/SGST vs IGST and branch/FY numbering; post, cancel and re-issue (never edit); Tally queue.
- Challans, dispatch with vehicle and proof of delivery; returns to saleable/damaged with credit notes; shade-mismatch warning per site.

### Phase 4 — Purchase
- Purchase orders, GRN with batch/shade/caliber/grade and freight/unloading/other charges allocated by value or weight to batch landed cost.
- Purchase invoices with quantity/rate variance warnings, debit notes / purchase returns, brand schemes with slab progress and claims.

### Phase 5 — Accounts
- Receipts (cash, UPI, cheque, NEFT, card) with oldest-first or manual allocation and advances; cheque register with bounce reversal; supplier payments.
- Outstanding with 0-30/31-60/61-90/90+ ageing, party statements, WhatsApp reminder links, credit status, influencer accrual on full payment.

### Phase 6 — Tally
- Agent API (queue, ack with 1/5/30-min backoff, inbound ledgers/receipts/balances, heartbeat) with hashed per-branch keys; XML builders; sync screen, retry and daily reconciliation.
- .NET 8 Windows service agent (apps/tally-agent) with install steps.

### Phase 7 — GST & messaging (groundwork)
- NIC e-invoice JSON builder and GSP adapter (`GSP_PROVIDER=mock` for testing), e-way bill endpoint; WhatsApp Business API adapter with wa.me fallback.
- E-invoice panel on posted invoices (payload preview, generate IRN, e-way bill); IRN, ack and e-way numbers on the invoice print.
- Direct invoices refuse line discounts above the user's role limit (orders go through approval).

### Phase 8 — CRM, dashboards, reports
- Leads, follow-ups, site visits with GPS and photos, lead → quotation; owner dashboard; 11 reports with Excel export; PWA manifest.

### Phase 9 — Go-live tools
- Opening stock import by batch/shade per godown/rack and opening outstanding import from Tally bill-wise details, both with validation preview.
- Go-live checklist page (Settings) with pass/warning/fail checks; UAT sheet in docs/uat.md.
- Influencer commission ledger and payout recording.

### Not done yet
- Playwright PDF rendering (print views use the browser's Save as PDF); signed QR image on the invoice print; SMTP email.
- Field PWA offline lead capture and barcode/QR scanning for GRN and dispatch.
- Edit screens for draft POs/GRNs/purchase invoices (API supports it); price list bulk import.
- Tally XML verified only against the spec, not a live TallyPrime; ESLint (lint currently runs the type checker); Docker images not yet built on a machine with Docker.
- Real client inputs: branch GSTIN (seed uses a placeholder that the go-live checklist flags), logo, price/approval rules, invoice formats.
