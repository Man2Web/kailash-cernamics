# UAT test sheet — Kailash Ceramics ERP

Run on **staging** with the client's real masters (or the demo seed). Tick Pass/Fail and note the
tester and date. Every flow in docs/phases.md has at least one row. Logins come from the seed
(change passwords before sharing staging).

| # | Area | Steps | Expected result | Pass/Fail | Notes |
| --- | --- | --- | --- | --- | --- |
| 0.1 | Login | Sign in as owner; wrong password 6 times in a minute | Dashboard opens; 6th attempt is blocked (429); attempts listed in Settings › Audit & logins | | |
| 0.2 | Session | Stay idle 20 min, then open a page | Page loads without re-login (refresh token rotates); after logout the back button cannot reopen data | | |
| 0.3 | 2FA | My account › enable 2FA with an authenticator app; sign out and in | Login asks for the 6-digit code | | |
| 0.4 | Branch switch | Switch branch in the top bar | Lists show only that branch's documents | | |
| 1.1 | Tile product | Catalogue › Products › New: tile 600x1200, 2 pcs/box, 15.5 sq ft/box, HSN 6907, 18%, image | Saved; image visible; sq m per box auto-filled | | |
| 1.2 | Sanitary product | New sanitary product (UNIT) with two colour variants | Saved with variants; no box fields required | | |
| 1.3 | Parties | New builder customer with GSTIN and two sites | Wrong GSTIN check digit is rejected; correct one saves | | |
| 1.3a | Search boxes | New order: click the customer box, then the product box; type part of a name; type a name that does not exist | Nothing opens on the click; only matches are listed; "+ New …" with the typed name when there are none | | |
| 1.5 | Import | Settings › Import: upload product-master-template.csv with one bad row | Preview flags the bad row; commit imports the rest | | |
| 2.1 | GRN | Purchase › GRN: 3 shades of one tile, post | Stock › product shows each shade with box + pcs (sq ft) | | |
| 2.2 | Transfer | Move 5 boxes of one shade from Main godown to Showroom (display) | Main reduces, Showroom DISPLAY increases; ledger shows two rows | | |
| 2.3 | Breakage | Record 3 pcs broken in godown with a photo | Stock moves to DAMAGED; available reduces | | |
| 2.4 | Adjustment | Adjust −2 boxes (count mismatch) | Goes to Approvals; stock changes only after approval | | |
| 2.5 | Counts | Compare Stock by shade/godown with a manual count of test data | Matches exactly | | |
| 3.1 | Room-wise quote | Quote with Hall 12×10 floor (5%) and Bath walls 8×6×7 minus 21 sq ft (8%) | Boxes = ceil(area × (1+wastage) ÷ sq ft per box); totals with CGST+SGST | | |
| 3.2 | Revision & share | Revise the quote; share on WhatsApp; print | Rev 2 shown with same number; WhatsApp opens with link; A4 print looks branded | | |
| 3.3 | Quote → order | Convert to sales order | Items copied, no amounts on the order; Reserve and Dispatch buttons shown | | |
| 3.4 | Reserve | Press Reserve | Each line reserves from ONE shade batch; a short batch opens the split dialog; saleable stock is unchanged, available reduces | | |
| 3.5 | Part dispatch | On the reserved order, Send to dispatch 4 of 6 boxes | 4 boxes on Dispatch details, 2 still reserved and still in Sold details | | |
| 3.6 | Dispatch | New order, press Dispatch | Challan is on the dispatch list at once; stock is unchanged until it is sent | | |
| 3.7 | Mark as sent | Mark the challan as sent with vehicle and driver; then Delivered with a photo | Stock reduces when sent; order shows Dispatched, then Delivered | | |
| 3.7a | Cancel | Cancel a challan not sent, one that is sent, and a whole order | Goods stay reserved; stock comes back; the reservation is freed | | |
| 3.8 | Shade warning | Deliver a different shade of the same tile to the same site | Warning shown before posting | | |
| 3.9 | Return | Return 2 boxes of a delivery to DAMAGED | DAMAGED stock increases; no amounts; more than was sent is refused | | |
| 4.1 | PO → GRN | PO for 100 boxes, GRN 90 | PO partially received; no rates on either | | |
| 5.0 | No finance | Look through the menu, the dashboard and Reports; open /sales/invoices and /accounts/receipts by hand | No amounts outside quotations, products and price lists; both pages say they are not part of this app | | |
| 8.1 | CRM | New lead → follow-up today → site visit check-in → convert to quotation | Quote opens prefilled; lead marked won | | |
| 8.2 | Dashboard | Open owner dashboard | Loads under 2 s with orders today, boxes sent, to dispatch, reserved, low stock, approvals | | |
| 8.3 | Reports | Sales in boxes by brand and by day, slow movers by shade; export to Excel | Boxes match what was sent; Excel opens | | |
| 9.1 | Opening data | Import opening stock by shade per godown | Counts signed off by client | | |

Sign-off: ______________________ (Kailash Ceramics)    Date: ____________
