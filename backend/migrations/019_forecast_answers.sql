-- ---------------------------------------------------------------------------
-- 019_forecast_answers
-- "Was the forecast right?": what the forecast said when a trip was shared (017), and
-- what the fisherman answered once he was back.
--
-- An answer keeps the harbour, the day and the figures. It has no link to the trip, the
-- phone or an account. Answers are counted and shown; they never change the safety advice.
--
-- Additive. The app does not ask until this has been run.
-- ---------------------------------------------------------------------------

ALTER TABLE family_trips
  ADD COLUMN IF NOT EXISTS said_wave_m double precision CHECK (said_wave_m >= 0),
  ADD COLUMN IF NOT EXISTS said_wind_kmh double precision CHECK (said_wind_kmh >= 0),
  ADD COLUMN IF NOT EXISTS answered boolean NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS forecast_answers (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  harbour       text   NOT NULL CHECK (length(harbour) BETWEEN 1 AND 80),
  answer        text   NOT NULL CHECK (answer IN ('calmer', 'same', 'rougher')),
  said_wave_m   double precision NOT NULL,
  said_wind_kmh double precision NOT NULL,
  day           date   NOT NULL DEFAULT current_date
);

CREATE INDEX IF NOT EXISTS forecast_answers_harbour_idx ON forecast_answers (harbour, day);

-- Closed to Supabase's Data API like every other table (see 013).
ALTER TABLE forecast_answers ENABLE ROW LEVEL SECURITY;
