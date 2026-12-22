-- Migration: 045_practice_session_sources
--
-- Practice on the website and in the iOS app on the same day must add up.
--
-- Every client uploads its own running total for the day, again and again.
-- practice_sessions held one row per user per day and /api/sync merged an
-- upload into it by per-field MAX, which keeps a repeated upload harmless but
-- makes ten answers on the web plus ten on the phone show as ten.
--
-- From here on practice_sessions is a derived per-day TOTAL. The counts each
-- client reports live in practice_session_sources, one row per user, day and
-- source ('web', 'ios'), and record_practice_sessions is the only writer of
-- both: an upload is merged into its own source row by MAX (so repeats still
-- change nothing), then the total row is rewritten as the SUM over the day's
-- sources. Nothing that reads practice_sessions changes: the profile heatmap,
-- the leaderboard functions (034, 037, 040), the weekly summary and the
-- analytics view keep reading the same columns of the same table.
--
-- Deploy order: either. Applied before the app code that calls the function,
-- the old code keeps writing the total row directly; the function notices a
-- total that is ahead of its sources and credits the difference to 'web'
-- before doing anything else ("adopting" the legacy write), so nothing is
-- lost. Applied after, the new code falls back to the old read-merge-upsert
-- until the function exists. The iOS app has no such fallback: without the
-- function it uploads no day counts and keeps them on the phone, because a
-- day it wrote straight into the total would be backfilled as 'web' and then
-- counted twice.
--
-- Safe to re-run: every statement is CREATE OR REPLACE, IF [NOT] EXISTS,
-- DROP ... IF EXISTS before CREATE, or ON CONFLICT DO NOTHING.

-- ---------------------------------------------------------------------------
-- 1. Per-source counts
-- ---------------------------------------------------------------------------
-- The bounds are those migration 043 put on practice_sessions: one row is one
-- user's day on one client, and 5000 answers is far beyond a real day.
CREATE TABLE IF NOT EXISTS public.practice_session_sources (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_date date NOT NULL,
  source text NOT NULL,
  questions_attempted integer NOT NULL DEFAULT 0,
  questions_correct integer NOT NULL DEFAULT 0,
  case_scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, session_date, source),
  CONSTRAINT practice_session_sources_source_known
    CHECK (source IN ('web', 'ios')),
  CONSTRAINT practice_session_sources_counts_nonnegative
    CHECK (questions_attempted >= 0 AND questions_correct >= 0),
  CONSTRAINT practice_session_sources_correct_within_attempted
    CHECK (questions_correct <= questions_attempted),
  CONSTRAINT practice_session_sources_attempted_daily_cap
    CHECK (questions_attempted <= 5000)
);

ALTER TABLE public.practice_session_sources ENABLE ROW LEVEL SECURITY;

-- Owners may read their rows. There is deliberately no INSERT, UPDATE or
-- DELETE policy and no such grant: every write goes through
-- record_practice_sessions (SECURITY DEFINER), so a client cannot post a
-- source row of its own making. The service role (profile reset) bypasses RLS.
DROP POLICY IF EXISTS "Users read own session sources" ON public.practice_session_sources;
CREATE POLICY "Users read own session sources" ON public.practice_session_sources
  FOR SELECT USING ((SELECT auth.uid()) = user_id);

REVOKE ALL ON TABLE public.practice_session_sources FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.practice_session_sources TO authenticated;
GRANT ALL ON TABLE public.practice_session_sources TO service_role;

-- ---------------------------------------------------------------------------
-- 2. Case-score helpers
-- ---------------------------------------------------------------------------
-- case_scores is {"<key>": {"attempted": n, "correct": n}}. These helpers
-- are internal: only the statements and functions below call them.

-- The correct count that goes with an attempted count held at the 5000-a-day
-- cap. Past the cap it is scaled down by the same factor, so a clamped day
-- keeps its accuracy instead of turning into 5000 out of 5000; under the cap
-- it is only kept within attempted.
CREATE OR REPLACE FUNCTION public.practice_capped_correct(p_attempted numeric, p_correct numeric)
RETURNS integer
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_attempted > 5000 THEN floor(LEAST(p_correct, p_attempted) * 5000 / p_attempted)
    ELSE GREATEST(LEAST(p_correct, p_attempted), 0)
  END::integer;
$$;

-- Keep the well-formed entries of a client- or legacy-supplied case_scores
-- value and drop the rest, so one bad entry never fails an upload. Counts are
-- whole numbers in 0..1,000,000 with correct <= attempted, then held to the
-- 5000-a-day cap; at most 64 keys of at most 64 characters are kept.
CREATE OR REPLACE FUNCTION public.practice_case_scores_clean(p_scores jsonb)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH entries AS (
    SELECT
      e.key,
      CASE WHEN jsonb_typeof(e.value) = 'object'
                AND jsonb_typeof(e.value->'attempted') = 'number'
           THEN (e.value->>'attempted')::numeric END AS attempted,
      CASE WHEN jsonb_typeof(e.value) = 'object'
                AND jsonb_typeof(e.value->'correct') = 'number'
           THEN (e.value->>'correct')::numeric END AS correct
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p_scores) = 'object' THEN p_scores ELSE '{}'::jsonb END
    ) AS e
  ),
  valid AS (
    SELECT
      key,
      LEAST(attempted, 5000) AS attempted,
      public.practice_capped_correct(attempted, correct) AS correct
    FROM entries
    WHERE attempted IS NOT NULL
      AND correct IS NOT NULL
      AND attempted BETWEEN 0 AND 1000000
      AND correct BETWEEN 0 AND 1000000
      AND attempted = trunc(attempted)
      AND correct = trunc(correct)
      AND correct <= attempted
      AND char_length(key) BETWEEN 1 AND 64
    ORDER BY key
    LIMIT 64
  )
  SELECT COALESCE(
    jsonb_object_agg(
      key,
      jsonb_build_object('attempted', attempted::integer, 'correct', correct)
    ),
    '{}'::jsonb
  )
  FROM valid;
$$;

-- Combine two already-clean case_scores values key by key.
--   'max'    the larger count of each key (one source, uploaded repeatedly)
--   'sum'    the counts added, then held to the daily cap (several sources)
--   'excess' what p_a has beyond p_b, keys with nothing beyond it left out
-- correct never exceeds attempted in the result.
CREATE OR REPLACE FUNCTION public.practice_case_scores_combine(
  p_a jsonb,
  p_b jsonb,
  p_mode text
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH keys AS (
    SELECT jsonb_object_keys(p_a) AS key
    UNION
    SELECT jsonb_object_keys(p_b) AS key
  ),
  pairs AS (
    SELECT
      key,
      COALESCE((p_a->key->>'attempted')::integer, 0) AS a_attempted,
      COALESCE((p_a->key->>'correct')::integer, 0) AS a_correct,
      COALESCE((p_b->key->>'attempted')::integer, 0) AS b_attempted,
      COALESCE((p_b->key->>'correct')::integer, 0) AS b_correct
    FROM keys
  ),
  combined AS (
    SELECT
      key,
      CASE p_mode
        WHEN 'max' THEN GREATEST(a_attempted, b_attempted)
        WHEN 'sum' THEN a_attempted + b_attempted
        ELSE GREATEST(a_attempted - b_attempted, 0)
      END AS attempted,
      CASE p_mode
        WHEN 'max' THEN GREATEST(a_correct, b_correct)
        WHEN 'sum' THEN a_correct + b_correct
        ELSE GREATEST(a_correct - b_correct, 0)
      END AS correct
    FROM pairs
  )
  SELECT COALESCE(
    jsonb_object_agg(
      key,
      jsonb_build_object(
        'attempted', LEAST(attempted, 5000),
        'correct', public.practice_capped_correct(attempted, correct)
      )
    ) FILTER (WHERE p_mode <> 'excess' OR attempted > 0),
    '{}'::jsonb
  )
  FROM combined;
$$;

REVOKE ALL ON FUNCTION public.practice_capped_correct(numeric, numeric)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.practice_case_scores_clean(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.practice_case_scores_combine(jsonb, jsonb, text)
  FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Existing days belong to the website
-- ---------------------------------------------------------------------------
-- Until now the website was the only client, so every stored total becomes
-- the day's 'web' row with the same numbers (brought within the table's
-- bounds; a row beyond them predates migration 043's checks).
INSERT INTO public.practice_session_sources
  (user_id, session_date, source, questions_attempted, questions_correct, case_scores, updated_at)
SELECT
  ps.user_id,
  ps.session_date,
  'web',
  LEAST(GREATEST(ps.questions_attempted, 0), 5000),
  public.practice_capped_correct(GREATEST(ps.questions_attempted, 0), ps.questions_correct),
  public.practice_case_scores_clean(ps.case_scores),
  ps.updated_at
FROM public.practice_sessions ps
ON CONFLICT (user_id, session_date, source) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. The one writer
-- ---------------------------------------------------------------------------
-- p_sessions is an array of
--   {session_date, questions_attempted, questions_correct, case_scores}
-- for the caller (auth.uid()); p_source says which client is reporting. Each
-- element is that client's running total for that day, so sending the same
-- element twice, or an older one after a newer one, changes nothing.
--
-- Per element, under a lock that serialises all of one user's calls:
--   a. Adopt legacy writes. A stored total ahead of the sum of the day's
--      source rows was written directly by code from before this migration
--      (a deploy gap, or an upload still in flight); the difference is added
--      to the 'web' row so the rewrite in (c) does not lose it.
--   b. Merge the element into the caller's source row by per-field MAX.
--   c. Rewrite the day's practice_sessions row as the SUM over its sources.
--
-- A malformed call (unknown source, not an array, more than 500 elements, a
-- bad date, a count that is not a whole number in 0..1,000,000, correct above
-- attempted) raises and stores nothing. Malformed case_scores entries are
-- dropped instead. Counts above 5000 are accepted and held at 5000, per
-- source and for the total (correct scaled down with them), so the checks on
-- both tables can never fail an upload.
--
-- SECURITY DEFINER because clients have no write access to
-- practice_session_sources; the only user id it ever touches is auth.uid().
CREATE OR REPLACE FUNCTION public.record_practice_sessions(
  p_source text,
  p_sessions jsonb
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  c_daily_cap CONSTANT integer := 5000;
  c_max_count CONSTANT numeric := 1000000;
  c_max_sessions CONSTANT integer := 500;
  v_uid uuid := auth.uid();
  v_item jsonb;
  v_date_text text;
  v_date date;
  v_attempted_raw numeric;
  v_correct_raw numeric;
  v_attempted integer;
  v_correct integer;
  v_cases jsonb;
  v_total_attempted integer;
  v_total_correct integer;
  v_total_cases jsonb;
  v_has_total boolean;
  v_sum_attempted bigint;
  v_sum_correct bigint;
  v_sum_cases jsonb;
  v_extra_attempted integer;
  v_extra_correct integer;
  v_extra_cases jsonb;
  v_source_cases jsonb;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'record_practice_sessions: not authenticated';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('web', 'ios') THEN
    RAISE EXCEPTION 'record_practice_sessions: unknown source'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_sessions IS NULL OR jsonb_typeof(p_sessions) <> 'array' THEN
    RAISE EXCEPTION 'record_practice_sessions: sessions must be a JSON array'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF jsonb_array_length(p_sessions) > c_max_sessions THEN
    RAISE EXCEPTION 'record_practice_sessions: at most % sessions per call', c_max_sessions
      USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- One user's calls run one at a time, whichever days they carry: two tabs
  -- or two devices cannot interleave between reading the sources and
  -- rewriting the total, and calls with overlapping days cannot deadlock.
  PERFORM pg_advisory_xact_lock(hashtextextended('practice_sessions:' || v_uid::text, 0));

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_sessions)
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'record_practice_sessions: each session must be a JSON object'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_date_text := CASE WHEN jsonb_typeof(v_item->'session_date') = 'string'
                        THEN v_item->>'session_date' END;
    IF v_date_text IS NULL OR v_date_text !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'record_practice_sessions: session_date must be YYYY-MM-DD'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    BEGIN
      v_date := v_date_text::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'record_practice_sessions: session_date is not a real date'
        USING ERRCODE = 'invalid_parameter_value';
    END;

    v_attempted_raw := CASE WHEN jsonb_typeof(v_item->'questions_attempted') = 'number'
                            THEN (v_item->>'questions_attempted')::numeric END;
    v_correct_raw := CASE WHEN jsonb_typeof(v_item->'questions_correct') = 'number'
                          THEN (v_item->>'questions_correct')::numeric END;
    IF v_attempted_raw IS NULL
       OR v_attempted_raw <> trunc(v_attempted_raw)
       OR v_attempted_raw < 0
       OR v_attempted_raw > c_max_count THEN
      RAISE EXCEPTION
        'record_practice_sessions: questions_attempted must be a whole number in 0..1000000'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    IF v_correct_raw IS NULL
       OR v_correct_raw <> trunc(v_correct_raw)
       OR v_correct_raw < 0
       OR v_correct_raw > v_attempted_raw THEN
      RAISE EXCEPTION
        'record_practice_sessions: questions_correct must be a whole number in 0..questions_attempted'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;

    v_attempted := LEAST(v_attempted_raw, c_daily_cap)::integer;
    v_correct := public.practice_capped_correct(v_attempted_raw, v_correct_raw);
    v_cases := public.practice_case_scores_clean(v_item->'case_scores');

    -- The total row is locked as well as the user: code from before this
    -- migration upserts it without taking the advisory lock, and must wait
    -- here rather than slip in between (a) and (c).
    SELECT ps.questions_attempted, ps.questions_correct, ps.case_scores
      INTO v_total_attempted, v_total_correct, v_total_cases
      FROM public.practice_sessions ps
     WHERE ps.user_id = v_uid AND ps.session_date = v_date
       FOR UPDATE;
    v_has_total := FOUND;

    -- (a) Adopt whatever the total holds beyond its sources.
    IF v_has_total THEN
      SELECT COALESCE(sum(s.questions_attempted), 0), COALESCE(sum(s.questions_correct), 0)
        INTO v_sum_attempted, v_sum_correct
        FROM public.practice_session_sources s
       WHERE s.user_id = v_uid AND s.session_date = v_date;
      v_sum_cases := '{}'::jsonb;
      FOR v_source_cases IN
        SELECT s.case_scores FROM public.practice_session_sources s
         WHERE s.user_id = v_uid AND s.session_date = v_date
      LOOP
        v_sum_cases := public.practice_case_scores_combine(v_sum_cases, v_source_cases, 'sum');
      END LOOP;

      -- A total from before migration 043's checks can sit beyond the cap;
      -- it is compared as the capped row it was backfilled as, or the part
      -- the cap removed would be adopted as new answers.
      v_extra_attempted := GREATEST(
        LEAST(GREATEST(v_total_attempted, 0), c_daily_cap) - v_sum_attempted, 0
      );
      v_extra_correct := GREATEST(
        public.practice_capped_correct(GREATEST(v_total_attempted, 0), v_total_correct)
          - v_sum_correct,
        0
      );
      v_extra_cases := public.practice_case_scores_combine(
        public.practice_case_scores_clean(v_total_cases), v_sum_cases, 'excess'
      );

      IF v_extra_attempted > 0 OR v_extra_correct > 0 OR v_extra_cases <> '{}'::jsonb THEN
        INSERT INTO public.practice_session_sources AS s
          (user_id, session_date, source, questions_attempted, questions_correct, case_scores, updated_at)
        VALUES
          (v_uid, v_date, 'web', v_extra_attempted, LEAST(v_extra_correct, v_extra_attempted),
           v_extra_cases, now())
        ON CONFLICT (user_id, session_date, source) DO UPDATE SET
          questions_attempted = LEAST(s.questions_attempted + v_extra_attempted, c_daily_cap),
          questions_correct = LEAST(
            s.questions_correct + v_extra_correct,
            LEAST(s.questions_attempted + v_extra_attempted, c_daily_cap)
          ),
          case_scores = public.practice_case_scores_combine(s.case_scores, v_extra_cases, 'sum'),
          updated_at = now();
      END IF;
    END IF;

    -- (b) The caller's own row: per-field MAX, so a repeat changes nothing
    -- (and then writes nothing).
    INSERT INTO public.practice_session_sources AS s
      (user_id, session_date, source, questions_attempted, questions_correct, case_scores, updated_at)
    VALUES (v_uid, v_date, p_source, v_attempted, v_correct, v_cases, now())
    ON CONFLICT (user_id, session_date, source) DO UPDATE SET
      questions_attempted = GREATEST(s.questions_attempted, EXCLUDED.questions_attempted),
      questions_correct = LEAST(
        GREATEST(s.questions_correct, EXCLUDED.questions_correct),
        GREATEST(s.questions_attempted, EXCLUDED.questions_attempted)
      ),
      case_scores = public.practice_case_scores_combine(s.case_scores, EXCLUDED.case_scores, 'max'),
      updated_at = now()
    WHERE s.questions_attempted < EXCLUDED.questions_attempted
       OR s.questions_correct < EXCLUDED.questions_correct
       OR s.case_scores IS DISTINCT FROM
          public.practice_case_scores_combine(s.case_scores, EXCLUDED.case_scores, 'max');

    -- (c) The total every reader uses: the sum over the day's sources.
    SELECT COALESCE(sum(s.questions_attempted), 0), COALESCE(sum(s.questions_correct), 0)
      INTO v_sum_attempted, v_sum_correct
      FROM public.practice_session_sources s
     WHERE s.user_id = v_uid AND s.session_date = v_date;
    v_sum_cases := '{}'::jsonb;
    FOR v_source_cases IN
      SELECT s.case_scores FROM public.practice_session_sources s
       WHERE s.user_id = v_uid AND s.session_date = v_date
    LOOP
      v_sum_cases := public.practice_case_scores_combine(v_sum_cases, v_source_cases, 'sum');
    END LOOP;
    v_attempted := LEAST(v_sum_attempted, c_daily_cap)::integer;
    v_correct := public.practice_capped_correct(v_sum_attempted, v_sum_correct);

    INSERT INTO public.practice_sessions AS ps
      (user_id, session_date, questions_attempted, questions_correct, case_scores, updated_at)
    VALUES (v_uid, v_date, v_attempted, v_correct, v_sum_cases, now())
    ON CONFLICT (user_id, session_date) DO UPDATE SET
      questions_attempted = EXCLUDED.questions_attempted,
      questions_correct = EXCLUDED.questions_correct,
      case_scores = EXCLUDED.case_scores,
      updated_at = now()
    WHERE ps.questions_attempted IS DISTINCT FROM EXCLUDED.questions_attempted
       OR ps.questions_correct IS DISTINCT FROM EXCLUDED.questions_correct
       OR ps.case_scores IS DISTINCT FROM EXCLUDED.case_scores;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION public.record_practice_sessions(text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_practice_sessions(text, jsonb) TO authenticated;

-- ---------------------------------------------------------------------------
-- 5. A deleted day takes its sources with it
-- ---------------------------------------------------------------------------
-- Otherwise the next upload for that day would sum the surviving source rows
-- and bring the deleted numbers back. The profile reset deletes both tables
-- itself; this covers the reset in code deployed before this migration, and
-- any other delete of a total row. SECURITY DEFINER because the deleting role
-- may be a user, who has no DELETE on the sources table.
CREATE OR REPLACE FUNCTION public.delete_practice_session_sources()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.practice_session_sources s
   WHERE s.user_id = OLD.user_id AND s.session_date = OLD.session_date;
  RETURN OLD;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_practice_session_sources() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS practice_sessions_delete_sources ON public.practice_sessions;
CREATE TRIGGER practice_sessions_delete_sources
  AFTER DELETE ON public.practice_sessions
  FOR EACH ROW
  EXECUTE FUNCTION public.delete_practice_session_sources();
