-- ---------------------------------------------------------------------------
-- Migration: 044_drop_student_write_policies
--
-- Second half of 043. Apply only AFTER the app code that ships with 043 is
-- deployed: the code before it wrote assignment_progress and class_memberships
-- rows with the student's own client and stops working once these policies go.
-- Safe to re-run.
-- ---------------------------------------------------------------------------

-- assignment_progress: students read their rows, Postgres writes them. The
-- FOR ALL policy let a student write any counters straight into their own row
-- (questions_attempted = target, completed_at = now()) and skip the
-- assignment. Every write now goes through record_assignment_answer,
-- reset_assignment_progress and remove_class_member (migration 043).
DROP POLICY IF EXISTS "Students can manage own assignment progress" ON public.assignment_progress;
DROP POLICY IF EXISTS "Students can view own assignment progress" ON public.assignment_progress;
CREATE POLICY "Students can view own assignment progress"
  ON public.assignment_progress FOR SELECT
  USING (auth.uid() = student_id);

-- class_memberships: no direct student INSERT. "Students can join classes"
-- only checked auth.uid() = student_id, so anyone who knew a class's uuid
-- could enrol without the class code. Joining happens in the /classes/join
-- server action, which checks the code and inserts with the service role.
DROP POLICY IF EXISTS "Students can join classes" ON public.class_memberships;
