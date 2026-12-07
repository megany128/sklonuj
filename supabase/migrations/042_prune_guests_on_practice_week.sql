-- Prune guest leaderboard rows on the practice week, not the UTC week.
--
-- The board's week is made of practice days, and a practice day starts at
-- 05:00 UTC (src/lib/utils/practice-week.ts), so the week turns over on
-- Monday 05:00 UTC. prune_guest_practice_sessions() (migration 037) still
-- cut at Monday 00:00 UTC: the midnight run of the snapshots cron deleted
-- last week's guest rows five hours before the board stopped showing that
-- week, dropping guests from it and shifting everyone's rank and the
-- participant count.
--
-- Same signature, return value and grants as 037; only the cutoff moves.
-- The clock is read in UTC explicitly so the session time zone can't shift
-- it. Safe to run before or after the code that uses practiceWeek(): with
-- the older code it only delays pruning by five hours.

CREATE OR REPLACE FUNCTION public.prune_guest_practice_sessions()
RETURNS integer
LANGUAGE sql
VOLATILE
SECURITY INVOKER
SET search_path = public
AS $$
  WITH deleted AS (
    DELETE FROM public.guest_practice_sessions
    WHERE session_date
      < date_trunc('week', (now() AT TIME ZONE 'UTC') - interval '5 hours')::date
    RETURNING 1
  )
  SELECT count(*)::integer FROM deleted;
$$;

REVOKE ALL ON FUNCTION public.prune_guest_practice_sessions() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prune_guest_practice_sessions() TO service_role;
