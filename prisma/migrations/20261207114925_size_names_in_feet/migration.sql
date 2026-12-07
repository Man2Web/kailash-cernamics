-- Tile sizes are shown in feet (packages/shared/src/tile-size.ts). Sizes still named the old mm way ("600x1200")
-- are renamed to their feet name ("2x4 ft"); the mm columns are unchanged. Feet per side: multiples of 150 mm are
-- trade sizes at 300 mm a foot (600 -> 2, 450 -> 1.5), anything else is mm / 304.8 to one decimal (800 -> 2.6).
-- A size is skipped when its feet name is already taken. Each rename is written to audit_log.
WITH feet AS (
  SELECT
    id,
    name AS old_name,
    CASE WHEN "lengthMm" % 150 = 0 THEN trim_scale("lengthMm" / 300.0) ELSE trim_scale(round("lengthMm" / 304.8, 1)) END AS l,
    CASE WHEN "widthMm" % 150 = 0 THEN trim_scale("widthMm" / 300.0) ELSE trim_scale(round("widthMm" / 304.8, 1)) END AS w,
    "createdAt"
  FROM size
  WHERE "deletedAt" IS NULL
    AND "lengthMm" > 0
    AND "widthMm" > 0
    AND name ~* '^\s*\d{3,4}\s*[x×*]\s*\d{3,4}\s*(mm)?\s*$'
),
named AS (
  SELECT id, old_name, l::text || 'x' || w::text || ' ft' AS new_name,
         row_number() OVER (PARTITION BY l, w ORDER BY "createdAt", id) AS rn
  FROM feet
),
todo AS (
  SELECT n.id, n.old_name, n.new_name
  FROM named n
  WHERE n.rn = 1 AND NOT EXISTS (SELECT 1 FROM size s WHERE s.name = n.new_name)
),
renamed AS (
  UPDATE size s
  SET name = t.new_name, "updatedAt" = now()
  FROM todo t
  WHERE s.id = t.id
  RETURNING s.id, t.old_name, t.new_name
)
INSERT INTO audit_log (id, entity, "entityId", action, before, after, "createdAt")
SELECT gen_random_uuid()::text, 'size', id, 'update',
       jsonb_build_object('name', old_name),
       jsonb_build_object('name', new_name, 'reason', 'sizes shown in feet'),
       now()
FROM renamed;
