REVOKE ALL ON public.archive_cohort_link_events FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.archive_cohort_link_events TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';