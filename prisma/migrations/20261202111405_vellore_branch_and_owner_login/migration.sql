-- Kailash runs a single branch, in Vellore. Data-only migration; each step is guarded so it is safe on any database.

-- 1. The original branch (seeded as CBE / Coimbatore) becomes VLR / Vellore. Its stock, documents and number
--    series stay with it: new numbers read KC/VLR/26-27/..., numbers already issued keep CBE.
WITH old AS (
  SELECT "id", "code", "name", "city" FROM "branch"
  WHERE "code" = 'CBE' AND NOT EXISTS (SELECT 1 FROM "branch" WHERE "code" = 'VLR')
), upd AS (
  UPDATE "branch" b
  SET "code" = 'VLR', "name" = 'KAILAS CERAMIX - Vellore', "city" = 'Vellore', "updatedAt" = CURRENT_TIMESTAMP
  FROM old WHERE b."id" = old."id"
  RETURNING b."id", b."code", b."name", b."city"
)
INSERT INTO "audit_log" ("id", "branchId", "entity", "entityId", "action", "before", "after")
SELECT gen_random_uuid()::text, upd."id", 'branch', upd."id", 'update',
       jsonb_build_object('code', old."code", 'name', old."name", 'city', old."city"),
       jsonb_build_object('code', upd."code", 'name', upd."name", 'city', upd."city")
FROM upd JOIN old ON old."id" = upd."id";

-- 2. Retire the demo Tiruppur branch (only present where demo data was loaded). Soft delete: its history stays,
--    but nobody can switch to it any more.
DELETE FROM "user_branch" WHERE "branchId" IN (SELECT "id" FROM "branch" WHERE "code" = 'TPR');
UPDATE "user" SET "defaultBranchId" = NULL, "updatedAt" = CURRENT_TIMESTAMP
WHERE "defaultBranchId" IN (SELECT "id" FROM "branch" WHERE "code" = 'TPR');
WITH upd AS (
  UPDATE "branch" SET "isActive" = false, "deletedAt" = CURRENT_TIMESTAMP, "updatedAt" = CURRENT_TIMESTAMP
  WHERE "code" = 'TPR' AND "deletedAt" IS NULL
  RETURNING "id", "code", "name"
)
INSERT INTO "audit_log" ("id", "branchId", "entity", "entityId", "action", "before", "after")
SELECT gen_random_uuid()::text, "id", 'branch', "id", 'delete',
       jsonb_build_object('code', "code", 'name', "name", 'isActive', true), jsonb_build_object('isActive', false)
FROM upd;

-- 3. Company address still holding the seeded Coimbatore default.
UPDATE "company" SET "address" = 'Vellore, Tamil Nadu', "updatedAt" = CURRENT_TIMESTAMP
WHERE "address" = 'Coimbatore, Tamil Nadu';

-- 4. The Super Admin signs in as admin@kcvlr.com. The password is not changed here: set it in My account.
WITH upd AS (
  UPDATE "user" SET "email" = 'admin@kcvlr.com', "updatedAt" = CURRENT_TIMESTAMP
  WHERE "email" = 'admin@kailashceramics.com' AND NOT EXISTS (SELECT 1 FROM "user" WHERE "email" = 'admin@kcvlr.com')
  RETURNING "id"
)
INSERT INTO "audit_log" ("id", "entity", "entityId", "action", "before", "after")
SELECT gen_random_uuid()::text, 'user', "id", 'update',
       jsonb_build_object('email', 'admin@kailashceramics.com'), jsonb_build_object('email', 'admin@kcvlr.com')
FROM upd;
