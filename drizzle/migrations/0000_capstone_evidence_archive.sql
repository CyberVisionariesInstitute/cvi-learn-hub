CREATE TABLE public.archive_cohorts (
  code text PRIMARY KEY CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{1,39}$'),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 200),
  notes text NOT NULL DEFAULT '' CHECK (char_length(notes) <= 2000),
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.archive_cohorts TO authenticated;
GRANT ALL ON public.archive_cohorts TO service_role;
ALTER TABLE public.archive_cohorts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "archive cohorts admin read" ON public.archive_cohorts FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "archive cohorts admin insert" ON public.archive_cohorts FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin') AND created_by = auth.uid());

CREATE TABLE public.archive_cohort_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cohort_code text NOT NULL REFERENCES public.archive_cohorts(code),
  workflow text NOT NULL CHECK (workflow IN ('w12', 'pki')),
  record_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  basis text NOT NULL CHECK (basis IN ('source_cohort_label', 'admin_reviewed', 'roster_review')),
  source_value text,
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 1000),
  verified_by uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workflow, record_id)
);
CREATE INDEX archive_cohort_links_cohort_idx ON public.archive_cohort_links (cohort_code);
GRANT SELECT, INSERT, DELETE ON public.archive_cohort_links TO authenticated;
GRANT ALL ON public.archive_cohort_links TO service_role;
ALTER TABLE public.archive_cohort_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "archive links admin read" ON public.archive_cohort_links FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "archive links admin insert" ON public.archive_cohort_links FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin') AND verified_by = auth.uid());
CREATE POLICY "archive links admin delete" ON public.archive_cohort_links FOR DELETE TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.archive_export_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id uuid NOT NULL,
  scope text NOT NULL CHECK (scope IN ('individual', 'cohort')),
  cohort_code text,
  record_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  file_count integer NOT NULL,
  manifest_sha256 text NOT NULL,
  archive_sha256 text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.archive_export_log TO authenticated;
GRANT ALL ON public.archive_export_log TO service_role;
ALTER TABLE public.archive_export_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "archive export log admin read" ON public.archive_export_log FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));
CREATE POLICY "archive export log admin insert" ON public.archive_export_log FOR INSERT TO authenticated WITH CHECK (public.has_role(auth.uid(), 'admin') AND actor_id = auth.uid());