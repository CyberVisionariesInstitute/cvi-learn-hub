REVOKE ALL ON public.archive_cohorts, public.archive_cohort_links, public.archive_export_log FROM anon, authenticated;
GRANT SELECT, INSERT ON public.archive_cohorts TO authenticated;
GRANT SELECT, INSERT, DELETE ON public.archive_cohort_links TO authenticated;
GRANT SELECT, INSERT ON public.archive_export_log TO authenticated;