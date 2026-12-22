-- Account deletion that a client can ask for with its own session.
--
-- The website deletes an account from a server action with the service-role
-- key (src/routes/profile/+page.server.ts, deleteAccount). The iOS app has no
-- server of its own and talks to Supabase directly, and Apple requires an app
-- that can create an account to be able to delete it, so the app needs a way
-- in that does not hold the service-role key.
--
-- SECURITY DEFINER because only the owner may delete from auth.users. The
-- function takes no argument: the only account it can ever remove is the
-- caller's own (auth.uid()), so there is nothing to pass a wrong id into.
-- Everything that hangs off the user (profiles, user_progress, user_settings,
-- practice_sessions, user_badges, class memberships, ...) goes with it
-- through the existing ON DELETE CASCADE foreign keys, exactly as with
-- auth.admin.deleteUser.

CREATE OR REPLACE FUNCTION public.delete_own_account()
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'delete_own_account: not authenticated' USING ERRCODE = '28000';
  END IF;

  DELETE FROM auth.users WHERE id = v_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_own_account() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_own_account() TO authenticated;
