-- Track one-time default seeding per team in Postgres so deleted defaults never resurrect
ALTER TABLE teams
  ADD COLUMN IF NOT EXISTS dictionary_seeded BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS followups_seeded BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE teams t
SET
  dictionary_seeded = EXISTS (SELECT 1 FROM categories c WHERE c.team_id = t.id)
    OR EXISTS (
      SELECT 1 FROM audit_events ae
      WHERE ae.team_id = t.id AND ae.entity_type IN ('category', 'title')
    ),
  followups_seeded = EXISTS (SELECT 1 FROM followup_items f WHERE f.team_id = t.id)
    OR EXISTS (
      SELECT 1 FROM audit_events ae
      WHERE ae.team_id = t.id AND ae.entity_type = 'followup_item'
    );
