# Runbook

Add every production error and its fix here during the build and after go-live.

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Tally sync items stuck in PENDING | Agent not running or Tally closed | Check Windows service "KailashTallyAgent"; open TallyPrime and load company |
| Tally error "Ledger does not exist" | Master not synced first | Retry; queue should push master first; check tally_mapping |
| SSL not issued for crm subdomain | A record missing or not propagated | Check DNS A record → 82.29.165.177; redeploy in Coolify |
| Disk almost full | Old Docker images / logs | `docker system prune` (careful), rotate logs, check backup retention |
| `pnpm install` skips Prisma/SWC postinstall | pnpm 10+ blocks dependency build scripts | Packages are listed under `allowBuilds` in pnpm-workspace.yaml; run `pnpm exec prisma generate` if the client is missing |
| `initdb: could not create directory ... File exists` on `pnpm db:start` | Two db-start processes initialising `.pgdata` at once | Stop all `db-start.mjs` processes, delete `.pgdata`, start once |
| E2E tests fail with 429 on login | Login rate limit (5/min) | Tests set `LOGIN_RATE_LIMIT=10000` in apps/api/test/setup.ts |
| `400 Idempotency-Key header is required` | A write call without the header | The web `api()` client adds it; scripts/agents must send a unique key per action |
| `Do not know how to serialize a BigInt` | BigInt money reached JSON.stringify | API patches BigInt.toJSON in main.ts (patchBigIntJson); tests in test/setup.ts |
| Ctrl+S does nothing in a dialog form | Form mounted after the keyboard hook ran | `useFormKeys` returns a callback ref; pass it as `<form ref={...}>` |
| MinIO image can't be pulled | MinIO stopped publishing Docker images | Uploads use the `kailash-ceramics-files` volume (UPLOAD_DIR); set S3_* to use any S3-compatible store |
| Login works locally but not on the hosted URL (logged out at once) | Secure cookies over plain http, or proxy hops wrong | COOKIE_SECURE=auto (follows the request protocol) and TRUST_PROXY=2 on Coolify |
| Everyone hits the login rate limit together on the hosted URL | API saw the proxy's IP for all users | TRUST_PROXY must equal the number of proxies in front of the API (2 on Coolify) |
| `pnpm db:seed` fails with `Cannot find module '@gc/shared'` on a fresh checkout | packages/shared is used from its built `dist/`, which doesn't exist yet | Run `pnpm --filter @gc/shared build` once (or `pnpm dev`, which builds it), then seed again |
| Pressing Enter in a form does nothing | The form has two or more fields and no `type="submit"` button (browsers only submit on Enter when one exists) | Make the main action button `type="submit"` and run it from the form's `onSubmit` |
| Attendance scan page jumps to the login screen after a wrong password | The web `api()` client treated the 401 as an expired session | Paths that check a login themselves are listed in `CREDENTIAL_PATHS` in apps/web/src/lib/api.ts (no refresh, no redirect) |
| On a phone the whole page is zoomed out / scrolls sideways (`window.innerWidth` larger than the screen) | One element wider than the screen (e.g. a fixed-width input beside a button, or a non-wrapping `flex` row) widens the phone's layout viewport for the whole page | Find it: elements whose right edge passes the screen and that aren't inside an `overflow-x-auto` box. Fix with `flex-wrap`, `min-w-0` / `max-w-full`, or an icon-only button below `sm` |
| A PATCH that leaves a field out sets it back to its default (e.g. a renamed master switches back to Active) | Zod 4 applies `.default()` values even inside `.partial()`, so a missing `isActive` becomes `true` | Don't give update schemas defaults: build them from fields without `.default()` (as `sizeUpdateSchema` does) and let Prisma's column default fill new rows |
| An imported product can't be found by its SKU in a test | The importer saves SKUs in capitals ("TL-IMP-2x4" → "TL-IMP-2X4") | Look it up in capitals, or use an all-capitals SKU in the test row |
| A search box's suggestion list is cut off inside a line grid (only the top shows, or nothing) | The grid sits in an `overflow-x-auto` box, which also clips vertically, and the list was positioned inside it | Fixed for every page: `EntityInput` and `NativeSelect` draw their list through `Suggestions` (`components/common/suggestions.tsx`), a Radix popover portalled to the body. Any new type-to-search box should use `Suggestions` too, never an `absolute` list |
| Customer search by phone misses a saved customer ("9876543210" vs "98765 43210") | The list search is a plain `contains` on the phone text | `GET /parties` also matches the digits of the phone (`regexp_replace(phone, '[^0-9]', '')`) when the search text is a number |
| Local `pnpm dev`: API fails with "Database `kailash_erp` does not exist" though `pnpm db:start` ran before | Another project's Postgres is already on port 5442, so the API talks to it | Start this project's DB on another port (`DEV_DB_PORT=5443 node scripts/db-start.mjs`) and run the API with `DATABASE_URL` on that port; for tests set `TEST_DATABASE_URL` the same way |
| `EADDRINUSE :3000` for the API when the app is started by a preview/launcher | The launcher sets `PORT=3000` for the web app and the API reads `PORT` too | Start with `PORT=4000 pnpm dev` (the API's port); Next is pinned to `-p 3000` |
| 403 "You don't have permission (shipment.write)" right after adding a permission | The dev DB's roles don't have the new code yet, and the API caches a user's permissions for 30 s | Run `pnpm db:seed` (grants new permissions to the default roles) and wait 30 s or restart the API. Users on custom access must have it ticked by hand |
| A sales e2e test's second order stays unconfirmed ("Confirm the order before invoicing") | The order went for approval: a rate far below MRP is a discount above the user's limit, and a back-dated earlier invoice makes the customer's account overdue for the credit check | Use a rate near MRP, and back-date invoices only after every order is posted |
| A tile sale of 22 pcs (4 per box) is billed as 24 pcs | Sales round tiles up to whole boxes unless the product has `allowLooseSale` | Expected. Set `allowLooseSale: true` on the product when loose pieces may be sold |
| Sales by employee show "Not set" | Invoices before the client-requirements release never recorded a salesperson | New quotations, orders and invoices record it; the box reports count older invoices for the user who billed them |
