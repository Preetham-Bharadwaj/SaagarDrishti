-- ---------------------------------------------------------------------------
-- 018_family_place
-- "Tell my family" (017) may also show where the phone last was, if the fisherman
-- turns that on. Only the newest place is kept, never a track, and it is erased when
-- he says that he is back or turns it off.
--
--   seen_ashore  that place was at the shore after a trip out, or about when he was due
--   went_out     some place since the trip was shared was more than 2 km from land
--
-- Neither says that anybody is safe: only his own tap does (home_at).
-- Additive. The app hides the map until these columns exist.
-- ---------------------------------------------------------------------------

ALTER TABLE family_trips
  ADD COLUMN IF NOT EXISTS seen_lat double precision CHECK (seen_lat BETWEEN -90 AND 90),
  ADD COLUMN IF NOT EXISTS seen_lon double precision CHECK (seen_lon BETWEEN -180 AND 180),
  ADD COLUMN IF NOT EXISTS seen_accuracy_m integer CHECK (seen_accuracy_m >= 0),
  ADD COLUMN IF NOT EXISTS seen_at timestamptz,
  ADD COLUMN IF NOT EXISTS seen_near text,
  ADD COLUMN IF NOT EXISTS seen_ashore boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS went_out boolean NOT NULL DEFAULT false;
