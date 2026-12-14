-- Group active work_entries within non-finalized reports by each person's first entry time of the day
-- while preserving relative entry order within each person's block and leaving finalized snapshots untouched.
WITH keyed AS (
  SELECT
    we.id,
    we.group_id,
    wg.report_id,
    we.position,
    we.created_at,
    CASE
      WHEN we.completed_by_member_id IS NOT NULL THEN 'member:' || we.completed_by_member_id::text
      WHEN NULLIF(TRIM(we.completed_by_label), '') IS NOT NULL THEN 'label:' || LOWER(TRIM(we.completed_by_label))
      WHEN we.created_by_user_id IS NOT NULL THEN 'user:' || we.created_by_user_id::text
      ELSE NULL
    END AS person_key
  FROM work_entries we
  INNER JOIN work_groups wg ON wg.id = we.group_id
  INNER JOIN daily_reports dr ON dr.id = wg.report_id
  WHERE we.deleted_at IS NULL
    AND dr.status <> 'finalized'
),
person_first AS (
  SELECT DISTINCT ON (report_id, person_key)
    report_id,
    person_key,
    created_at AS first_created_at,
    position AS first_position,
    id AS first_entry_id
  FROM keyed
  WHERE person_key IS NOT NULL
  ORDER BY report_id, person_key, created_at ASC, position ASC, id ASC
),
ranked AS (
  SELECT
    k.id,
    (ROW_NUMBER() OVER (
      PARTITION BY k.group_id
      ORDER BY
        CASE WHEN k.person_key IS NULL THEN 1 ELSE 0 END ASC,
        pf.first_created_at ASC NULLS LAST,
        pf.first_position ASC NULLS LAST,
        pf.first_entry_id ASC NULLS LAST,
        k.position ASC,
        k.created_at ASC,
        k.id ASC
    ) * 10)::int AS new_position
  FROM keyed k
  LEFT JOIN person_first pf
    ON pf.report_id = k.report_id AND pf.person_key = k.person_key
),
updated_entries AS (
  UPDATE work_entries we
  SET position = ranked.new_position
  FROM ranked
  WHERE we.id = ranked.id
    AND we.position IS DISTINCT FROM ranked.new_position
  RETURNING we.group_id
)
UPDATE daily_reports dr
SET version = dr.version + 1
WHERE dr.id IN (
  SELECT DISTINCT wg.report_id
  FROM work_groups wg
  INNER JOIN updated_entries ue ON ue.group_id = wg.id
);
