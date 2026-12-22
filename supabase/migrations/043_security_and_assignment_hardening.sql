-- Migration: 043_security_and_assignment_hardening
--
-- Closes the holes an audit found in what a signed-in user can do with their
-- own JWT against the REST API, and moves the assignment writes that have to
-- be atomic into Postgres. Safe to re-run: every statement is CREATE OR
-- REPLACE, IF [NOT] EXISTS, or guarded.
--
-- Deploy order: apply this migration, deploy the app, then apply 044. This
-- file only adds and tightens things the previously deployed code does not
-- rely on, so it is safe to apply ahead of the deploy. The app code that ships
-- with it calls record_assignment_answer, reset_assignment_progress,
-- remove_class_member and emails_for_users. Migration 044 then removes the two
-- policies that let a student write assignment_progress and class_memberships
-- rows directly, which the old code needed and the new code does not.

-- ---------------------------------------------------------------------------
-- 1. profiles.is_admin must not be writable by clients
-- ---------------------------------------------------------------------------
-- The "Users update own profile" policy (migration 001) is row-level only, so
-- any user could `PATCH /profiles?id=eq.<self>` with {"is_admin": true} and
-- become an admin. A column-level REVOKE does nothing while the table-level
-- grant exists, so the table-level INSERT/UPDATE grants go and are replaced by
-- grants on exactly the columns the app writes with the user's own client:
--   display_name            profile page, classes page, /api/profile/display-name
--   avatar_id               avatar picker
--   email_reminders, reminder_day, reminder_days, reminder_hour_utc,
--   teacher_email_updates   profile page email preferences, signup opt-out
--   show_on_leaderboard     /api/leaderboard/global/toggle
--   id                      the two display-name upserts send it (and PostgREST
--                           lists it in ON CONFLICT DO UPDATE SET); the RLS
--                           policies still pin it to auth.uid()
--   updated_at              bookkeeping
-- Not granted: is_admin, last_weekly_email_at (cron, service role), created_at.
-- A column added to profiles later needs its own GRANT here before a client
-- can write it.
REVOKE INSERT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;

GRANT INSERT (
  id, display_name, avatar_id, email_reminders, reminder_day, reminder_days,
  reminder_hour_utc, show_on_leaderboard, teacher_email_updates
) ON public.profiles TO authenticated;

GRANT UPDATE (
  id, display_name, avatar_id, email_reminders, reminder_day, reminder_days,
  reminder_hour_utc, show_on_leaderboard, teacher_email_updates, updated_at
) ON public.profiles TO authenticated;

-- Second layer, in case a later migration re-grants the table wholesale: a
-- trigger that refuses any change of is_admin unless the statement runs as the
-- service role or a database owner (SQL editor, migrations).
CREATE OR REPLACE FUNCTION public.protect_profile_is_admin()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_privileged boolean;
BEGIN
  v_privileged :=
    current_user IN ('service_role', 'postgres', 'supabase_admin')
    OR COALESCE((SELECT r.rolsuper FROM pg_roles r WHERE r.rolname = current_user), false);

  IF v_privileged THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_admin IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'is_admin cannot be set by this role' USING ERRCODE = '42501';
    END IF;
  ELSIF NEW.is_admin IS DISTINCT FROM OLD.is_admin THEN
    RAISE EXCEPTION 'is_admin cannot be changed by this role' USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS protect_profile_is_admin ON public.profiles;
CREATE TRIGGER protect_profile_is_admin
  BEFORE INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_is_admin();

-- ---------------------------------------------------------------------------
-- 2. assignment_progress: students read their rows, Postgres writes them
-- ---------------------------------------------------------------------------
-- The FOR ALL policy lets a student write any counters straight into their own
-- row (questions_attempted = target, completed_at = now()) and skip the
-- assignment. This migration adds the SECURITY DEFINER functions that replace
-- those writes; the policy itself is narrowed to SELECT in migration 044, which
-- is applied once the app code that calls these functions is live (the code
-- deployed before it still writes the row as the student).

-- One answered question. Replaces the endpoint's read-modify-write (four round
-- trips, and two quick answers could overwrite each other): the row is locked,
-- so concurrent answers from two tabs each count.
--
-- Scoring is the endpoint's, unchanged: case_scores is keyed "<case>_<number>"
-- when both are given and "<case>" when only the case is, each value
-- {attempts, correct}; an answer with no case key still counts toward the
-- totals. An assignment is completed when questions_attempted first reaches
-- target_questions; completed_at is never cleared here (the old endpoint
-- re-derived it on every answer and could null it after the teacher raised
-- the target).
--
-- p_mistake is appended to mistakes unless it is identical to the entry
-- already last in the list (older clients resend their whole recent list with
-- every answer), and the list keeps its newest 50.
--
-- Returns {questions_attempted, questions_correct, completed_at,
-- just_completed, class_id}. Whether the whole class has now finished is
-- deliberately not decided here: two students finishing at the same moment
-- cannot see each other's uncommitted row, so the endpoint checks after commit.
CREATE OR REPLACE FUNCTION public.record_assignment_answer(
  p_assignment_id uuid,
  p_correct boolean,
  p_case_key text DEFAULT NULL,
  p_number_key text DEFAULT NULL,
  p_mistake jsonb DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_class_id uuid;
  v_target integer;
  v_row public.assignment_progress%ROWTYPE;
  v_scores jsonb;
  v_entry jsonb;
  v_key text;
  v_entry_attempts integer := 0;
  v_entry_correct integer := 0;
  v_mistakes jsonb;
  v_len integer;
  v_attempted integer;
  v_correct integer;
  v_completed_at timestamptz;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_assignment_id IS NULL OR p_correct IS NULL THEN
    RAISE EXCEPTION 'assignment id and correct are required' USING ERRCODE = '22023';
  END IF;
  IF p_case_key IS NOT NULL
     AND p_case_key NOT IN ('nom', 'gen', 'dat', 'acc', 'voc', 'loc', 'ins') THEN
    RAISE EXCEPTION 'Invalid case key' USING ERRCODE = '22023';
  END IF;
  IF p_number_key IS NOT NULL AND p_number_key NOT IN ('sg', 'pl') THEN
    RAISE EXCEPTION 'Invalid number key' USING ERRCODE = '22023';
  END IF;
  IF p_mistake IS NOT NULL AND jsonb_typeof(p_mistake) = 'null' THEN
    p_mistake := NULL;
  END IF;
  IF p_mistake IS NOT NULL
     AND (jsonb_typeof(p_mistake) <> 'object' OR length(p_mistake::text) > 4000) THEN
    RAISE EXCEPTION 'Invalid mistake' USING ERRCODE = '22023';
  END IF;

  SELECT a.class_id, a.target_questions
    INTO v_class_id, v_target
    FROM public.assignments a
   WHERE a.id = p_assignment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.class_memberships m
     WHERE m.class_id = v_class_id AND m.student_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this class' USING ERRCODE = '42501';
  END IF;

  -- Make sure the row exists, then take its lock for the rest of the transaction.
  INSERT INTO public.assignment_progress (assignment_id, student_id)
  VALUES (p_assignment_id, v_uid)
  ON CONFLICT (assignment_id, student_id) DO NOTHING;

  SELECT * INTO v_row
    FROM public.assignment_progress ap
   WHERE ap.assignment_id = p_assignment_id AND ap.student_id = v_uid
     FOR UPDATE;

  v_attempted := v_row.questions_attempted + 1;
  v_correct := v_row.questions_correct + CASE WHEN p_correct THEN 1 ELSE 0 END;

  v_scores := CASE WHEN jsonb_typeof(v_row.case_scores) = 'object'
                   THEN v_row.case_scores ELSE '{}'::jsonb END;
  IF p_case_key IS NOT NULL THEN
    v_key := CASE WHEN p_number_key IS NOT NULL
                  THEN p_case_key || '_' || p_number_key ELSE p_case_key END;
    v_entry := v_scores -> v_key;
    IF jsonb_typeof(v_entry -> 'attempts') = 'number' THEN
      v_entry_attempts := floor((v_entry ->> 'attempts')::numeric)::integer;
    END IF;
    IF jsonb_typeof(v_entry -> 'correct') = 'number' THEN
      v_entry_correct := floor((v_entry ->> 'correct')::numeric)::integer;
    END IF;
    v_scores := jsonb_set(
      v_scores,
      ARRAY[v_key],
      jsonb_build_object(
        'attempts', v_entry_attempts + 1,
        'correct', v_entry_correct + CASE WHEN p_correct THEN 1 ELSE 0 END
      ),
      true
    );
  END IF;

  v_mistakes := CASE WHEN jsonb_typeof(v_row.mistakes) = 'array'
                     THEN v_row.mistakes ELSE '[]'::jsonb END;
  IF p_mistake IS NOT NULL THEN
    v_len := jsonb_array_length(v_mistakes);
    IF v_len = 0 OR (v_mistakes -> (v_len - 1)) IS DISTINCT FROM p_mistake THEN
      v_mistakes := v_mistakes || jsonb_build_array(p_mistake);
      v_len := v_len + 1;
      IF v_len > 50 THEN
        SELECT COALESCE(jsonb_agg(t.elem ORDER BY t.ord), '[]'::jsonb)
          INTO v_mistakes
          FROM jsonb_array_elements(v_mistakes) WITH ORDINALITY AS t(elem, ord)
         WHERE t.ord > v_len - 50;
      END IF;
    END IF;
  END IF;

  v_completed_at := COALESCE(
    v_row.completed_at,
    CASE WHEN v_attempted >= v_target THEN now() END
  );

  UPDATE public.assignment_progress ap
     SET questions_attempted = v_attempted,
         questions_correct = v_correct,
         case_scores = v_scores,
         mistakes = v_mistakes,
         completed_at = v_completed_at,
         updated_at = now()
   WHERE ap.id = v_row.id;

  RETURN jsonb_build_object(
    'questions_attempted', v_attempted,
    'questions_correct', v_correct,
    'completed_at', v_completed_at,
    'just_completed', v_row.completed_at IS NULL AND v_completed_at IS NOT NULL,
    'class_id', v_class_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_assignment_answer(uuid, boolean, text, text, jsonb)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.record_assignment_answer(uuid, boolean, text, text, jsonb)
  TO authenticated;

-- The student's "Retry" button on the assignment page: start their own row
-- over. Same effect as the UPDATE the page used to run as the student
-- (counters, case scores and mistakes cleared, completed_at cleared). Returns
-- false when there was no row to reset.
CREATE OR REPLACE FUNCTION public.reset_assignment_progress(p_assignment_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_class_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;

  SELECT a.class_id INTO v_class_id
    FROM public.assignments a
   WHERE a.id = p_assignment_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Assignment not found' USING ERRCODE = 'P0002';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.class_memberships m
     WHERE m.class_id = v_class_id AND m.student_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Not a member of this class' USING ERRCODE = '42501';
  END IF;

  UPDATE public.assignment_progress ap
     SET questions_attempted = 0,
         questions_correct = 0,
         completed_at = NULL,
         mistakes = '[]'::jsonb,
         case_scores = '{}'::jsonb,
         updated_at = now()
   WHERE ap.assignment_id = p_assignment_id AND ap.student_id = v_uid;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.reset_assignment_progress(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reset_assignment_progress(uuid) TO authenticated;

-- Removing a student (teacher) or leaving a class (student). Teachers only
-- ever had SELECT on assignment_progress, so the page's "delete this student's
-- progress" affected no rows and the departed student kept counting toward
-- the class's completion and accuracy figures. This deletes the membership and
-- that student's progress on the class's assignments in one transaction.
-- Returns whether a membership was actually removed.
CREATE OR REPLACE FUNCTION public.remove_class_member(p_class_id uuid, p_student_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_removed boolean;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Not authenticated' USING ERRCODE = '28000';
  END IF;
  IF p_class_id IS NULL OR p_student_id IS NULL THEN
    RAISE EXCEPTION 'class id and student id are required' USING ERRCODE = '22023';
  END IF;

  IF v_uid <> p_student_id AND NOT EXISTS (
    SELECT 1 FROM public.classes c WHERE c.id = p_class_id AND c.teacher_id = v_uid
  ) THEN
    RAISE EXCEPTION 'Only the class teacher or the student can do this' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.class_memberships m
   WHERE m.class_id = p_class_id AND m.student_id = p_student_id;
  v_removed := FOUND;

  -- Runs even when no membership was found, so rows left behind by removals
  -- made before this migration are cleaned up on a second attempt.
  DELETE FROM public.assignment_progress ap
   USING public.assignments a
   WHERE a.id = ap.assignment_id
     AND a.class_id = p_class_id
     AND ap.student_id = p_student_id;

  RETURN v_removed;
END;
$$;

REVOKE ALL ON FUNCTION public.remove_class_member(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.remove_class_member(uuid, uuid) TO authenticated;

-- When a teacher changes an assignment's target, students who have already
-- answered at least the new target become completed. Nobody is ever
-- un-completed: a student who finished under the old target stays finished.
-- A trigger, because teachers cannot (and should not) update progress rows.
CREATE OR REPLACE FUNCTION public.sync_assignment_completion()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.target_questions IS DISTINCT FROM OLD.target_questions THEN
    UPDATE public.assignment_progress ap
       SET completed_at = now()
     WHERE ap.assignment_id = NEW.id
       AND ap.completed_at IS NULL
       AND ap.questions_attempted >= NEW.target_questions;
  END IF;
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.sync_assignment_completion() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_assignment_completion ON public.assignments;
CREATE TRIGGER sync_assignment_completion
  AFTER UPDATE OF target_questions ON public.assignments
  FOR EACH ROW EXECUTE FUNCTION public.sync_assignment_completion();

-- ---------------------------------------------------------------------------
-- 3. class_memberships: no direct student INSERT
-- ---------------------------------------------------------------------------
-- "Students can join classes" only checks auth.uid() = student_id, so anyone
-- who knows (or guesses) a class's uuid can enrol without the class code. The
-- policy is dropped in migration 044, once the /classes/join action that
-- inserts with the service role is live (the code deployed before it still
-- inserts as the student).

-- ---------------------------------------------------------------------------
-- 4. practice_sessions sanity bounds
-- ---------------------------------------------------------------------------
-- These rows feed the public leaderboard and are written by the user's own
-- client. NOT VALID: existing rows are not checked, so the migration cannot
-- fail on old data; every insert and every later update of a row is checked.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'practice_sessions_counts_nonnegative'
       AND conrelid = 'public.practice_sessions'::regclass
  ) THEN
    ALTER TABLE public.practice_sessions
      ADD CONSTRAINT practice_sessions_counts_nonnegative
      CHECK (questions_attempted >= 0 AND questions_correct >= 0) NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'practice_sessions_correct_within_attempted'
       AND conrelid = 'public.practice_sessions'::regclass
  ) THEN
    ALTER TABLE public.practice_sessions
      ADD CONSTRAINT practice_sessions_correct_within_attempted
      CHECK (questions_correct <= questions_attempted) NOT VALID;
  END IF;

  -- One row is one user's day; 5000 answers is far beyond a real day of drills.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'practice_sessions_attempted_daily_cap'
       AND conrelid = 'public.practice_sessions'::regclass
  ) THEN
    ALTER TABLE public.practice_sessions
      ADD CONSTRAINT practice_sessions_attempted_daily_cap
      CHECK (questions_attempted <= 5000) NOT VALID;
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------
-- 5. Function hygiene
-- ---------------------------------------------------------------------------
-- Migration 029 replaced handle_new_user without the SET search_path that 001
-- had, leaving a SECURITY DEFINER function with a caller-controlled search
-- path. Same body as 029, search path pinned again.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, display_name)
  VALUES (
    NEW.id,
    LEFT(
      COALESCE(
        NULLIF(NEW.raw_user_meta_data->>'display_name', ''),
        NULLIF(NEW.raw_user_meta_data->>'full_name', ''),
        NULLIF(NEW.raw_user_meta_data->>'name', '')
      ),
      50
    )
  );
  INSERT INTO public.user_progress (user_id) VALUES (NEW.id);
  INSERT INTO public.user_settings (user_id) VALUES (NEW.id);
  RETURN NEW;
END;
$$;

-- The RLS helper functions are SECURITY DEFINER and take arbitrary ids, so
-- through /rest/v1/rpc they answered "is user X in class Y?" for anyone,
-- signed in or not. Signed-out callers lose them; `authenticated` keeps
-- EXECUTE because the policies that call them run as the querying role.
REVOKE EXECUTE ON FUNCTION public.is_class_member(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_class_teacher(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_assignment_teacher(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_snapshot_class_teacher(uuid, uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.is_class_participant(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_class_member(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_class_teacher(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_assignment_teacher(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_snapshot_class_teacher(uuid, uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_class_participant(uuid, uuid) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 6. Batch email lookup for the server
-- ---------------------------------------------------------------------------
-- Replaces one auth admin API request per student (class page, reminder and
-- summary crons) with a single query. Service role only: it returns email
-- addresses for arbitrary user ids.
CREATE OR REPLACE FUNCTION public.emails_for_users(p_ids uuid[])
RETURNS TABLE (id uuid, email text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT u.id, u.email::text
    FROM auth.users u
   WHERE u.id = ANY (p_ids)
     AND u.email IS NOT NULL
     AND u.email <> '';
$$;

REVOKE ALL ON FUNCTION public.emails_for_users(uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.emails_for_users(uuid[]) TO service_role;

-- ---------------------------------------------------------------------------
-- 7. Indexes
-- ---------------------------------------------------------------------------
-- Each of these repeats an index a constraint already maintains, and only
-- costs writes:
--   idx_classes_class_code               = classes UNIQUE (class_code)
--   idx_class_memberships_class_id       = leading column of UNIQUE (class_id, student_id)
--   idx_class_invitations_class_id       = leading column of UNIQUE (class_id, email)
--   idx_leaderboard_reactions_sent_check = UNIQUE (class_id, from_user_id, to_user_id, sent_date)
--   idx_classes_active                   = partial copy of the primary key on classes (id)
DROP INDEX IF EXISTS public.idx_classes_class_code;
DROP INDEX IF EXISTS public.idx_class_memberships_class_id;
DROP INDEX IF EXISTS public.idx_class_invitations_class_id;
DROP INDEX IF EXISTS public.idx_leaderboard_reactions_sent_check;
DROP INDEX IF EXISTS public.idx_classes_active;

-- class_progress_snapshots had no index leading with student_id: the
-- "Students can read own snapshots" policy, the student's own chart, and the
-- ON DELETE CASCADE from auth.users all scanned the table.
CREATE INDEX IF NOT EXISTS idx_class_progress_snapshots_student_id
  ON public.class_progress_snapshots (student_id);
