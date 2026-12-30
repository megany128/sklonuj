-- One call for everything /api/sync stores on the caller's user_progress row.
--
-- The endpoint used to read the row, merge it in JS, upsert it, and then call
-- merge_cell_schedule and merge_deck_progress: four requests, three writes of
-- the same row, and the upsert rewrote every score column whether or not it
-- had changed. sync_progress does the same merges in one call under one row
-- lock, and writes a column only when its merged value differs from what is
-- stored (an unchanged column keeps its stored value, so its TOAST data is
-- not rewritten; a call that changes nothing writes nothing).
--
-- The rules are those of src/routes/api/sync/sync-rules.ts, spacing.ts and
-- deck-progress.ts, and of migrations 039 and 041:
--   scores        per key, the entry with more attempts wins (more correct on
--                 a tie); keys only the stored row has are kept as they are
--   level         taken from the client
--   last_session  the later timestamp
--   longest_answer_streak  the greater
--   day streak    the later practice day wins; the longest is the greater
--   cell_schedule per cell, the more recent attempt wins (see 039)
--   deck_progress per deck, more attempts wins, then the more recent (see 041)
-- Because every merge is per key, a client may send only the keys that changed
-- since its last sync. A NULL argument leaves its columns alone.
--
-- Numbers 045 and 046 are taken by the per-client practice counts and
-- delete_own_account migrations.
--
-- merge_cell_schedule and merge_deck_progress are left as they are: the login
-- merge calls the first directly, and /api/sync falls back to both on a
-- database that does not have this function yet.

-- Scores: { key: { attempts, correct } }. Returns the column's new value, or
-- NULL when the stored one already holds everything the client sent.
--
-- A client sends a handful of keys into a column that can hold thousands, so
-- the stored object is not taken apart: only the incoming keys are looked up,
-- and the winners are added with one concatenation. Malformed incoming
-- entries are dropped one by one. Stored entries are trusted as they are
-- (every write of these columns is validated, and production holds no
-- malformed one); the JS merge in sync-rules.ts also drops malformed stored
-- entries, here one is replaced only when the client sends that key.
-- Numbers are cast only where the JSON says they are numbers, so a malformed
-- entry on either side never fails the call.
CREATE OR REPLACE FUNCTION public.sync_merge_scores(p_stored jsonb, p_incoming jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public
AS $$
DECLARE
  v_stored jsonb := CASE WHEN jsonb_typeof(p_stored) = 'object' THEN p_stored ELSE '{}'::jsonb END;
  v_winners jsonb;
BEGIN
  IF jsonb_typeof(p_incoming) = 'object' THEN
    WITH typed AS (
      SELECT
        e.key,
        e.value,
        CASE WHEN jsonb_typeof(e.value) = 'object' AND jsonb_typeof(e.value->'attempts') = 'number'
             THEN (e.value->>'attempts')::numeric END AS attempts,
        CASE WHEN jsonb_typeof(e.value) = 'object' AND jsonb_typeof(e.value->'correct') = 'number'
             THEN (e.value->>'correct')::numeric END AS correct,
        CASE WHEN jsonb_typeof(v_stored->e.key->'attempts') = 'number'
             THEN (v_stored->e.key->>'attempts')::numeric END AS stored_attempts,
        CASE WHEN jsonb_typeof(v_stored->e.key->'correct') = 'number'
             THEN (v_stored->e.key->>'correct')::numeric END AS stored_correct
      FROM jsonb_each(p_incoming) AS e
    )
    SELECT jsonb_object_agg(
      key,
      jsonb_build_object('attempts', value->'attempts', 'correct', value->'correct')
    )
    INTO v_winners
    FROM typed
    WHERE COALESCE(
            attempts >= 0 AND attempts <= 1000000 AND correct >= 0 AND correct <= attempts,
            false
          )
      AND (
        stored_attempts IS NULL
        OR stored_correct IS NULL
        OR attempts > stored_attempts
        OR (attempts = stored_attempts AND correct > stored_correct)
      );
  END IF;

  IF v_winners IS NOT NULL THEN
    RETURN v_stored || v_winners;
  END IF;
  -- Nothing to add. A stored value that is not an object still becomes one.
  IF jsonb_typeof(p_stored) = 'object' THEN
    RETURN NULL;
  END IF;
  RETURN v_stored;
END;
$$;

-- The spacing schedule: the merge of migration 039, without the row.
-- p_max_last is the latest `last` (epoch ms) a cell may carry.
CREATE OR REPLACE FUNCTION public.sync_merge_cells(
  p_stored jsonb,
  p_incoming jsonb,
  p_limit integer,
  p_max_last numeric
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH candidates AS (
    SELECT e.key, e.value, 0 AS priority
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p_incoming) = 'object' THEN p_incoming ELSE '{}'::jsonb END
    ) AS e
    UNION ALL
    SELECT e.key, e.value, 1 AS priority
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p_stored) = 'object' THEN p_stored ELSE '{}'::jsonb END
    ) AS e
  ),
  typed AS (
    SELECT
      key,
      value,
      priority,
      CASE WHEN jsonb_typeof(value->'last') = 'number'
           THEN (value->>'last')::numeric END AS last_ms,
      CASE WHEN jsonb_typeof(value->'box') = 'number'
           THEN (value->>'box')::numeric END AS box
    FROM candidates
    WHERE jsonb_typeof(value) = 'object'
      AND jsonb_typeof(value->'streak') = 'number'
  ),
  latest AS (
    SELECT DISTINCT ON (key) key, value, last_ms, box
    FROM typed
    WHERE last_ms IS NOT NULL AND box IS NOT NULL
      AND last_ms >= 0 AND last_ms <= p_max_last
    ORDER BY key, last_ms DESC, priority ASC
  ),
  kept AS (
    SELECT key, value
    FROM latest
    ORDER BY box DESC, last_ms DESC
    LIMIT p_limit
  )
  SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
  FROM kept;
$$;

-- Deck totals: the merge of migration 041, without the row.
CREATE OR REPLACE FUNCTION public.sync_merge_decks(
  p_stored jsonb,
  p_incoming jsonb,
  p_limit integer
)
RETURNS jsonb
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  WITH candidates AS (
    SELECT e.key, e.value, 0 AS priority
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p_incoming) = 'object' THEN p_incoming ELSE '{}'::jsonb END
    ) AS e
    UNION ALL
    SELECT e.key, e.value, 1 AS priority
    FROM jsonb_each(
      CASE WHEN jsonb_typeof(p_stored) = 'object' THEN p_stored ELSE '{}'::jsonb END
    ) AS e
  ),
  typed AS (
    SELECT
      key,
      value,
      priority,
      CASE WHEN jsonb_typeof(value->'attempts') = 'number'
           THEN (value->>'attempts')::numeric END AS attempts,
      CASE WHEN jsonb_typeof(value->'correct') = 'number'
           THEN (value->>'correct')::numeric END AS correct,
      CASE WHEN jsonb_typeof(value->'last') = 'number'
           THEN (value->>'last')::numeric END AS last_ms
    FROM candidates
    WHERE jsonb_typeof(value) = 'object'
      AND char_length(key) BETWEEN 1 AND 40
  ),
  best AS (
    SELECT DISTINCT ON (key) key, value, last_ms
    FROM typed
    WHERE attempts IS NOT NULL AND correct IS NOT NULL AND last_ms IS NOT NULL
      AND attempts >= 0 AND attempts <= 10000000
      AND correct >= 0 AND correct <= attempts
      AND last_ms >= 0
    ORDER BY key, attempts DESC, last_ms DESC, priority ASC
  ),
  kept AS (
    SELECT key, value
    FROM best
    ORDER BY last_ms DESC, key
    LIMIT p_limit
  )
  SELECT COALESCE(jsonb_object_agg(key, value), '{}'::jsonb)
  FROM kept;
$$;

-- A timestamp from text, or NULL when the text is not one.
CREATE OR REPLACE FUNCTION public.sync_parse_timestamp(p_value text)
RETURNS timestamptz
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF p_value IS NULL OR p_value = '' THEN
    RETURN NULL;
  END IF;
  RETURN p_value::timestamptz;
EXCEPTION WHEN others THEN
  RETURN NULL;
END;
$$;

-- p_progress: { level, case_scores, paradigm_scores?, lemma_scores?,
--               last_session?, longest_answer_streak? }
-- p_streak:   { current_streak, longest_streak, last_practice_date }
-- p_cells:    the spacing schedule, or the cells of it that changed
-- p_decks:    deck totals, or the decks that changed
-- Runs as the caller (auth.uid()), so RLS on user_progress still applies.
-- Creates the row when the caller has none.
CREATE OR REPLACE FUNCTION public.sync_progress(
  p_progress jsonb DEFAULT NULL,
  p_streak jsonb DEFAULT NULL,
  p_cells jsonb DEFAULT NULL,
  p_decks jsonb DEFAULT NULL,
  p_cell_limit integer DEFAULT 2000,
  p_skew_ms bigint DEFAULT 300000,
  p_deck_limit integer DEFAULT 50
)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  c_max_streak_days CONSTANT integer := 100000;
  c_max_answer_streak CONSTANT numeric := 1000000;
  v_user_id uuid := auth.uid();
  v_row public.user_progress%ROWTYPE;

  -- New values; NULL means "leave the stored value".
  v_level text;
  v_case jsonb;
  v_paradigm jsonb;
  v_lemma jsonb;
  v_last_session text;
  v_answer_streak integer;
  v_current_streak integer;
  v_longest_streak integer;
  v_practice_date date;
  v_cells jsonb;
  v_decks jsonb;

  v_merged jsonb;
  v_text text;
  v_number numeric;
  v_stored_ts timestamptz;
  v_incoming_ts timestamptz;
  v_in_current numeric;
  v_in_longest numeric;
  v_in_date date;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'sync_progress: not authenticated';
  END IF;
  -- A JSON null is "not sent", like an SQL NULL.
  p_progress := NULLIF(p_progress, 'null'::jsonb);
  p_streak := NULLIF(p_streak, 'null'::jsonb);
  p_cells := NULLIF(p_cells, 'null'::jsonb);
  p_decks := NULLIF(p_decks, 'null'::jsonb);
  IF p_progress IS NOT NULL AND jsonb_typeof(p_progress) <> 'object' THEN
    RAISE EXCEPTION 'sync_progress: progress must be a JSON object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_streak IS NOT NULL AND jsonb_typeof(p_streak) <> 'object' THEN
    RAISE EXCEPTION 'sync_progress: streak must be a JSON object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_cells IS NOT NULL AND jsonb_typeof(p_cells) <> 'object' THEN
    RAISE EXCEPTION 'sync_progress: cells must be a JSON object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_decks IS NOT NULL AND jsonb_typeof(p_decks) <> 'object' THEN
    RAISE EXCEPTION 'sync_progress: decks must be a JSON object'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_cell_limit IS NULL OR p_cell_limit < 0 OR p_deck_limit IS NULL OR p_deck_limit < 0 THEN
    RAISE EXCEPTION 'sync_progress: limits must be non-negative'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_skew_ms IS NULL THEN
    RAISE EXCEPTION 'sync_progress: skew must be given'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_progress IS NULL AND p_streak IS NULL AND p_cells IS NULL AND p_decks IS NULL THEN
    RETURN;
  END IF;

  -- The level is checked before anything is locked or created.
  IF p_progress IS NOT NULL THEN
    v_level := CASE WHEN jsonb_typeof(p_progress->'level') = 'string'
                    THEN p_progress->>'level' END;
    IF v_level IS NULL OR v_level NOT IN ('A1', 'A2', 'B1', 'B2') THEN
      RAISE EXCEPTION 'sync_progress: level must be one of A1, A2, B1, B2'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
  END IF;

  -- The row is made at sign-up; an account without one gets it here.
  INSERT INTO public.user_progress (user_id)
  VALUES (v_user_id)
  ON CONFLICT (user_id) DO NOTHING;

  SELECT * INTO v_row
  FROM public.user_progress
  WHERE user_id = v_user_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sync_progress: no user_progress row for the caller';
  END IF;

  IF p_progress IS NOT NULL THEN
    IF v_level IS NOT DISTINCT FROM v_row.level THEN
      v_level := NULL;
    END IF;

    IF p_progress ? 'case_scores' THEN
      v_case := public.sync_merge_scores(v_row.case_scores, p_progress->'case_scores');
    END IF;
    IF p_progress ? 'paradigm_scores' THEN
      v_paradigm := public.sync_merge_scores(v_row.paradigm_scores, p_progress->'paradigm_scores');
    END IF;
    IF p_progress ? 'lemma_scores' THEN
      v_lemma := public.sync_merge_scores(v_row.lemma_scores, p_progress->'lemma_scores');
    END IF;

    -- The later of the two timestamps; an empty or unreadable one loses.
    v_text := CASE WHEN jsonb_typeof(p_progress->'last_session') = 'string'
                   THEN p_progress->>'last_session' END;
    v_incoming_ts := public.sync_parse_timestamp(v_text);
    IF v_incoming_ts IS NOT NULL THEN
      v_stored_ts := public.sync_parse_timestamp(v_row.last_session);
      IF (v_stored_ts IS NULL OR v_stored_ts <= v_incoming_ts)
         AND v_text IS DISTINCT FROM v_row.last_session THEN
        v_last_session := v_text;
      END IF;
    END IF;

    v_number := CASE WHEN jsonb_typeof(p_progress->'longest_answer_streak') = 'number'
                     THEN (p_progress->>'longest_answer_streak')::numeric END;
    IF v_number IS NOT NULL THEN
      IF v_number < 0 OR v_number > c_max_answer_streak THEN
        RAISE EXCEPTION 'sync_progress: longest_answer_streak must be in 0..1000000'
          USING ERRCODE = 'invalid_parameter_value';
      END IF;
      IF trunc(v_number) > COALESCE(v_row.longest_answer_streak, 0) THEN
        v_answer_streak := trunc(v_number)::integer;
      END IF;
    END IF;
  END IF;

  IF p_streak IS NOT NULL THEN
    v_in_current := CASE WHEN jsonb_typeof(p_streak->'current_streak') = 'number'
                         THEN (p_streak->>'current_streak')::numeric END;
    v_in_longest := CASE WHEN jsonb_typeof(p_streak->'longest_streak') = 'number'
                         THEN (p_streak->>'longest_streak')::numeric END;
    IF v_in_current IS NULL OR v_in_current <> trunc(v_in_current)
       OR v_in_current < 0 OR v_in_current > c_max_streak_days
       OR v_in_longest IS NULL OR v_in_longest <> trunc(v_in_longest)
       OR v_in_longest < 0 OR v_in_longest > c_max_streak_days THEN
      RAISE EXCEPTION 'sync_progress: streak counts must be whole numbers in 0..100000'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    v_text := CASE WHEN jsonb_typeof(p_streak->'last_practice_date') = 'string'
                   THEN p_streak->>'last_practice_date' END;
    IF v_text IS NULL OR v_text !~ '^\d{4}-\d{2}-\d{2}$' THEN
      RAISE EXCEPTION 'sync_progress: last_practice_date must be YYYY-MM-DD'
        USING ERRCODE = 'invalid_parameter_value';
    END IF;
    BEGIN
      v_in_date := v_text::date;
    EXCEPTION WHEN others THEN
      RAISE EXCEPTION 'sync_progress: last_practice_date is not a real date'
        USING ERRCODE = 'invalid_parameter_value';
    END;

    -- A device with a fast clock (dated more than a day ahead of UTC today)
    -- changes nothing, and does not fail the rest of the sync.
    IF v_in_date <= (now() AT TIME ZONE 'UTC')::date + 1 THEN
      -- A streak can't be longer than the longest one.
      v_in_longest := GREATEST(v_in_longest, v_in_current);
      IF v_in_longest > GREATEST(COALESCE(v_row.longest_streak, 0), 0) THEN
        v_longest_streak := v_in_longest::integer;
      END IF;
      -- The current streak and its date move only forwards; on the same day
      -- the longer current streak wins.
      IF v_row.last_practice_date IS NULL OR v_in_date > v_row.last_practice_date THEN
        v_current_streak := v_in_current::integer;
        v_practice_date := v_in_date;
      ELSIF v_in_date = v_row.last_practice_date
            AND v_in_current > GREATEST(COALESCE(v_row.current_streak, 0), 0) THEN
        v_current_streak := v_in_current::integer;
      END IF;
    END IF;
  END IF;

  IF p_cells IS NOT NULL THEN
    v_merged := public.sync_merge_cells(
      v_row.cell_schedule,
      p_cells,
      p_cell_limit,
      (extract(epoch FROM clock_timestamp()) * 1000 + p_skew_ms)::numeric
    );
    IF v_merged IS DISTINCT FROM v_row.cell_schedule THEN
      v_cells := v_merged;
    END IF;
  END IF;

  IF p_decks IS NOT NULL THEN
    v_merged := public.sync_merge_decks(v_row.deck_progress, p_decks, p_deck_limit);
    IF v_merged IS DISTINCT FROM v_row.deck_progress THEN
      v_decks := v_merged;
    END IF;
  END IF;

  -- Nothing the row does not already hold: no write at all.
  IF v_level IS NULL AND v_case IS NULL AND v_paradigm IS NULL AND v_lemma IS NULL
     AND v_last_session IS NULL AND v_answer_streak IS NULL AND v_current_streak IS NULL
     AND v_longest_streak IS NULL AND v_practice_date IS NULL AND v_cells IS NULL
     AND v_decks IS NULL THEN
    RETURN;
  END IF;

  -- COALESCE hands an unchanged column its own stored value back, which
  -- Postgres recognises and keeps in place instead of writing it again.
  UPDATE public.user_progress AS up
  SET level = COALESCE(v_level, up.level),
      case_scores = COALESCE(v_case, up.case_scores),
      paradigm_scores = COALESCE(v_paradigm, up.paradigm_scores),
      lemma_scores = COALESCE(v_lemma, up.lemma_scores),
      last_session = COALESCE(v_last_session, up.last_session),
      longest_answer_streak = COALESCE(v_answer_streak, up.longest_answer_streak),
      current_streak = COALESCE(v_current_streak, up.current_streak),
      longest_streak = COALESCE(v_longest_streak, up.longest_streak),
      last_practice_date = COALESCE(v_practice_date, up.last_practice_date),
      cell_schedule = COALESCE(v_cells, up.cell_schedule),
      deck_progress = COALESCE(v_decks, up.deck_progress),
      updated_at = now()
  WHERE up.user_id = v_user_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.sync_merge_scores(jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_merge_scores(jsonb, jsonb) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_merge_cells(jsonb, jsonb, integer, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_merge_cells(jsonb, jsonb, integer, numeric)
  TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_merge_decks(jsonb, jsonb, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_merge_decks(jsonb, jsonb, integer)
  TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_parse_timestamp(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_parse_timestamp(text) TO authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.sync_progress(jsonb, jsonb, jsonb, jsonb, integer, bigint, integer)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sync_progress(jsonb, jsonb, jsonb, jsonb, integer, bigint, integer)
  TO authenticated, service_role;
