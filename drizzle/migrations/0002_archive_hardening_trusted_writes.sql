-- 1. Remove every client write path. Administrators keep read access through the existing read policies.
DROP POLICY IF EXISTS "archive cohorts admin insert" ON public.archive_cohorts;
DROP POLICY IF EXISTS "archive links admin insert" ON public.archive_cohort_links;
DROP POLICY IF EXISTS "archive links admin delete" ON public.archive_cohort_links;
DROP POLICY IF EXISTS "archive export log admin insert" ON public.archive_export_log;
REVOKE ALL ON public.archive_cohorts, public.archive_cohort_links, public.archive_export_log FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON public.archive_cohorts, public.archive_cohort_links, public.archive_export_log TO authenticated, service_role;

-- 2. Assurance labels. Rows that exist before this migration keep the default (legacy) label.
ALTER TABLE public.archive_cohorts
  ADD COLUMN assurance text NOT NULL DEFAULT 'legacy_client_write' CHECK (assurance IN ('legacy_client_write', 'server_verified'));
ALTER TABLE public.archive_export_log
  ADD COLUMN assurance text NOT NULL DEFAULT 'legacy_client_write' CHECK (assurance IN ('legacy_client_write', 'server_verified')),
  ADD COLUMN archive_bytes bigint,
  ADD COLUMN withheld_count integer,
  ADD COLUMN excluded_count integer;
ALTER TABLE public.archive_cohort_links
  ADD COLUMN assurance text NOT NULL DEFAULT 'legacy_client_write' CHECK (assurance IN ('legacy_client_write', 'server_verified')),
  ADD COLUMN status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn')),
  ADD COLUMN status_changed_at timestamptz,
  ADD COLUMN status_changed_by uuid,
  ADD COLUMN status_reason text;

-- 3. Append-only mapping history.
CREATE TABLE public.archive_cohort_link_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  link_id uuid NOT NULL REFERENCES public.archive_cohort_links(id),
  action text NOT NULL CHECK (action IN ('verified', 'withdrawn', 'legacy_import')),
  workflow text NOT NULL CHECK (workflow IN ('w12', 'pki')),
  record_id uuid NOT NULL,
  owner_user_id uuid NOT NULL,
  cohort_code text NOT NULL,
  basis text NOT NULL,
  source_value text,
  reason text NOT NULL CHECK (char_length(reason) <= 1200),
  actor_id uuid NOT NULL,
  assurance text NOT NULL CHECK (assurance IN ('legacy_client_write', 'server_verified')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX archive_cohort_link_events_link_idx ON public.archive_cohort_link_events (link_id);
CREATE INDEX archive_cohort_link_events_created_idx ON public.archive_cohort_link_events (created_at DESC);
GRANT SELECT ON public.archive_cohort_link_events TO authenticated, service_role;
ALTER TABLE public.archive_cohort_link_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "archive link events admin read" ON public.archive_cohort_link_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

-- Existing links are preserved and carried into the history with a legacy label.
INSERT INTO public.archive_cohort_link_events (link_id, action, workflow, record_id, owner_user_id, cohort_code, basis, source_value, reason, actor_id, assurance, created_at)
SELECT l.id, 'legacy_import', l.workflow, l.record_id, l.owner_user_id, l.cohort_code, l.basis, l.source_value,
       left('Recorded before server-only writes were enforced. Original review note: ' || l.note, 1200), l.verified_by, 'legacy_client_write', l.verified_at
FROM public.archive_cohort_links l;

-- 4. Append-only enforcement, for every role.
CREATE FUNCTION public.archive_block_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'ARCHIVE_APPEND_ONLY: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.archive_block_change() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER archive_export_log_append_only BEFORE UPDATE OR DELETE ON public.archive_export_log FOR EACH ROW EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_export_log_no_truncate BEFORE TRUNCATE ON public.archive_export_log FOR EACH STATEMENT EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_link_events_append_only BEFORE UPDATE OR DELETE ON public.archive_cohort_link_events FOR EACH ROW EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_link_events_no_truncate BEFORE TRUNCATE ON public.archive_cohort_link_events FOR EACH STATEMENT EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_links_no_delete BEFORE DELETE ON public.archive_cohort_links FOR EACH ROW EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_links_no_truncate BEFORE TRUNCATE ON public.archive_cohort_links FOR EACH STATEMENT EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_cohorts_append_only BEFORE UPDATE OR DELETE ON public.archive_cohorts FOR EACH ROW EXECUTE FUNCTION public.archive_block_change();
CREATE TRIGGER archive_cohorts_no_truncate BEFORE TRUNCATE ON public.archive_cohorts FOR EACH STATEMENT EXECUTE FUNCTION public.archive_block_change();

-- 5. Server-only trusted write routines. Each re-checks the administrator role of the actor it is given.
CREATE FUNCTION public.archive_assert_admin(_actor uuid) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _actor IS NULL OR NOT public.has_role(_actor, 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'ARCHIVE_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE FUNCTION public.archive_create_cohort(_actor uuid, _code text, _title text, _notes text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.archive_assert_admin(_actor);
  IF EXISTS (SELECT 1 FROM public.archive_cohorts WHERE code = _code) THEN RAISE EXCEPTION 'ARCHIVE_COHORT_EXISTS'; END IF;
  INSERT INTO public.archive_cohorts (code, title, notes, created_by, created_at, assurance)
  VALUES (_code, btrim(_title), coalesce(_notes, ''), _actor, now(), 'server_verified');
END $$;

CREATE FUNCTION public.archive_verify_links(_actor uuid, _cohort_code text, _basis text, _note text, _records jsonb) RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  r jsonb; _workflow text; _record uuid; _owner uuid; _assignment_owner uuid; _src uuid; _label text; _link public.archive_cohort_links%ROWTYPE; _link_id uuid; _n integer := 0;
BEGIN
  PERFORM public.archive_assert_admin(_actor);
  IF NOT EXISTS (SELECT 1 FROM public.archive_cohorts WHERE code = _cohort_code) THEN RAISE EXCEPTION 'ARCHIVE_COHORT_NOT_FOUND'; END IF;
  IF _basis NOT IN ('source_cohort_label', 'admin_reviewed', 'roster_review') THEN RAISE EXCEPTION 'ARCHIVE_BAD_BASIS'; END IF;
  IF _note IS NULL OR char_length(btrim(_note)) < 5 OR char_length(_note) > 1000 THEN RAISE EXCEPTION 'ARCHIVE_NOTE_REQUIRED'; END IF;
  IF _records IS NULL OR jsonb_typeof(_records) <> 'array' OR jsonb_array_length(_records) = 0 OR jsonb_array_length(_records) > 200 THEN RAISE EXCEPTION 'ARCHIVE_BAD_RECORDS'; END IF;

  FOR r IN SELECT * FROM jsonb_array_elements(_records) LOOP
    _workflow := r->>'workflow';
    _record := (r->>'recordId')::uuid;
    _owner := NULL; _label := NULL; _src := NULL; _assignment_owner := NULL;
    IF _workflow = 'w12' THEN
      SELECT a.owner_user_id, a.source_w11_attempt_id INTO _owner, _src FROM public.w12_attempts a WHERE a.id = _record;
      IF NOT FOUND THEN RAISE EXCEPTION 'ARCHIVE_RECORD_NOT_FOUND'; END IF;
      IF _src IS NOT NULL THEN
        SELECT nullif(btrim(w.cohort_label), '') INTO _label FROM public.w11_attempts w WHERE w.id = _src AND w.owner_user_id = _owner;
      END IF;
    ELSIF _workflow = 'pki' THEN
      SELECT p.owner_id, a.user_id INTO _owner, _assignment_owner FROM public.projects p LEFT JOIN public.assignments a ON a.id = p.assignment_id WHERE p.id = _record;
      IF NOT FOUND THEN RAISE EXCEPTION 'ARCHIVE_RECORD_NOT_FOUND'; END IF;
      IF _assignment_owner IS DISTINCT FROM _owner THEN RAISE EXCEPTION 'ARCHIVE_OWNER_MISMATCH'; END IF;
    ELSE
      RAISE EXCEPTION 'ARCHIVE_BAD_WORKFLOW';
    END IF;
    IF _owner IS NULL THEN RAISE EXCEPTION 'ARCHIVE_OWNER_MISMATCH'; END IF;
    IF _basis = 'source_cohort_label' AND _label IS DISTINCT FROM _cohort_code THEN RAISE EXCEPTION 'ARCHIVE_LABEL_MISMATCH'; END IF;

    SELECT * INTO _link FROM public.archive_cohort_links l WHERE l.workflow = _workflow AND l.record_id = _record FOR UPDATE;
    IF FOUND THEN
      IF _link.status = 'active' THEN RAISE EXCEPTION 'ARCHIVE_ALREADY_LINKED'; END IF;
      UPDATE public.archive_cohort_links SET cohort_code = _cohort_code, owner_user_id = _owner, basis = _basis, source_value = _label, note = btrim(_note),
        verified_by = _actor, verified_at = now(), assurance = 'server_verified', status = 'active', status_changed_at = now(), status_changed_by = _actor, status_reason = NULL
      WHERE id = _link.id;
      _link_id := _link.id;
    ELSE
      INSERT INTO public.archive_cohort_links (cohort_code, workflow, record_id, owner_user_id, basis, source_value, note, verified_by, verified_at, assurance, status)
      VALUES (_cohort_code, _workflow, _record, _owner, _basis, _label, btrim(_note), _actor, now(), 'server_verified', 'active')
      RETURNING id INTO _link_id;
    END IF;
    INSERT INTO public.archive_cohort_link_events (link_id, action, workflow, record_id, owner_user_id, cohort_code, basis, source_value, reason, actor_id, assurance)
    VALUES (_link_id, 'verified', _workflow, _record, _owner, _cohort_code, _basis, _label, btrim(_note), _actor, 'server_verified');
    _n := _n + 1;
  END LOOP;
  RETURN _n;
END $$;

CREATE FUNCTION public.archive_withdraw_link(_actor uuid, _workflow text, _record uuid, _reason text) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _link public.archive_cohort_links%ROWTYPE;
BEGIN
  PERFORM public.archive_assert_admin(_actor);
  IF _reason IS NULL OR char_length(btrim(_reason)) < 5 OR char_length(_reason) > 1000 THEN RAISE EXCEPTION 'ARCHIVE_REASON_REQUIRED'; END IF;
  SELECT * INTO _link FROM public.archive_cohort_links l WHERE l.workflow = _workflow AND l.record_id = _record FOR UPDATE;
  IF NOT FOUND OR _link.status <> 'active' THEN RAISE EXCEPTION 'ARCHIVE_LINK_NOT_ACTIVE'; END IF;
  UPDATE public.archive_cohort_links SET status = 'withdrawn', status_changed_at = now(), status_changed_by = _actor, status_reason = btrim(_reason) WHERE id = _link.id;
  INSERT INTO public.archive_cohort_link_events (link_id, action, workflow, record_id, owner_user_id, cohort_code, basis, source_value, reason, actor_id, assurance)
  VALUES (_link.id, 'withdrawn', _link.workflow, _link.record_id, _link.owner_user_id, _link.cohort_code, _link.basis, _link.source_value, btrim(_reason), _actor, 'server_verified');
END $$;

CREATE FUNCTION public.archive_log_export(_actor uuid, _export_id uuid, _scope text, _cohort_code text, _record_refs jsonb, _file_count integer, _manifest_sha256 text, _archive_sha256 text, _archive_bytes bigint, _withheld_count integer, _excluded_count integer) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.archive_assert_admin(_actor);
  IF _scope NOT IN ('individual', 'cohort') THEN RAISE EXCEPTION 'ARCHIVE_BAD_SCOPE'; END IF;
  IF (_scope = 'cohort') <> (_cohort_code IS NOT NULL) THEN RAISE EXCEPTION 'ARCHIVE_BAD_SCOPE'; END IF;
  IF _scope = 'cohort' AND NOT EXISTS (SELECT 1 FROM public.archive_cohorts WHERE code = _cohort_code) THEN RAISE EXCEPTION 'ARCHIVE_COHORT_NOT_FOUND'; END IF;
  IF _manifest_sha256 !~ '^[0-9a-f]{64}$' OR _archive_sha256 !~ '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'ARCHIVE_BAD_DIGEST'; END IF;
  IF _record_refs IS NULL OR jsonb_typeof(_record_refs) <> 'array' OR jsonb_array_length(_record_refs) = 0 THEN RAISE EXCEPTION 'ARCHIVE_BAD_RECORDS'; END IF;
  IF _file_count IS NULL OR _file_count < 1 OR _archive_bytes IS NULL OR _archive_bytes < 1 OR coalesce(_withheld_count, -1) < 0 OR coalesce(_excluded_count, -1) < 0 THEN RAISE EXCEPTION 'ARCHIVE_BAD_COUNTS'; END IF;
  INSERT INTO public.archive_export_log (id, actor_id, scope, cohort_code, record_refs, file_count, manifest_sha256, archive_sha256, created_at, assurance, archive_bytes, withheld_count, excluded_count)
  VALUES (_export_id, _actor, _scope, _cohort_code, _record_refs, _file_count, _manifest_sha256, _archive_sha256, now(), 'server_verified', _archive_bytes, _withheld_count, _excluded_count);
END $$;

REVOKE ALL ON FUNCTION public.archive_assert_admin(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_create_cohort(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_verify_links(uuid, text, text, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_withdraw_link(uuid, text, uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.archive_log_export(uuid, uuid, text, text, jsonb, integer, text, text, bigint, integer, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.archive_create_cohort(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_verify_links(uuid, text, text, text, jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_withdraw_link(uuid, text, uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.archive_log_export(uuid, uuid, text, text, jsonb, integer, text, text, bigint, integer, integer) TO service_role;

NOTIFY pgrst, 'reload schema';