-- Administration Console: account status, verified cohort membership, append-only account history.

CREATE TABLE public.admin_account_status (
  user_id uuid PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('active', 'deactivated')),
  reason text NOT NULL DEFAULT '' CHECK (char_length(reason) <= 1000),
  changed_by uuid NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.admin_account_status TO authenticated, service_role;
ALTER TABLE public.admin_account_status ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin account status admin read" ON public.admin_account_status FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.admin_cohort_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  cohort_code text NOT NULL REFERENCES public.archive_cohorts(code),
  status text NOT NULL CHECK (status IN ('active', 'completed', 'transferred', 'withdrawn', 'recorded_in_error')),
  note text NOT NULL CHECK (char_length(note) BETWEEN 5 AND 1000),
  verified_by uuid NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, cohort_code)
);
CREATE INDEX admin_cohort_memberships_cohort_idx ON public.admin_cohort_memberships (cohort_code);
GRANT SELECT ON public.admin_cohort_memberships TO authenticated, service_role;
ALTER TABLE public.admin_cohort_memberships ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin cohort memberships admin read" ON public.admin_cohort_memberships FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE TABLE public.admin_account_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  seq bigint GENERATED ALWAYS AS IDENTITY,
  created_at timestamptz NOT NULL DEFAULT now(),
  actor_id uuid NOT NULL,
  actor_email text,
  account_id uuid NOT NULL,
  account_email text,
  account_name text,
  action text NOT NULL CHECK (action IN ('deactivate', 'reactivate', 'signin_block', 'signin_unblock', 'cohort_membership', 'delete_account')),
  outcome text NOT NULL CHECK (outcome IN ('ok', 'failed', 'started', 'deleted', 'partial')),
  ref_event_id uuid,
  details jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX admin_account_events_account_idx ON public.admin_account_events (account_id, created_at DESC);
CREATE INDEX admin_account_events_ref_idx ON public.admin_account_events (ref_event_id);
GRANT SELECT ON public.admin_account_events TO authenticated, service_role;
ALTER TABLE public.admin_account_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "admin account events admin read" ON public.admin_account_events FOR SELECT TO authenticated USING (public.has_role(auth.uid(), 'admin'));

CREATE FUNCTION public.admin_block_change() RETURNS trigger LANGUAGE plpgsql SET search_path = '' AS $$
BEGIN
  RAISE EXCEPTION 'ADMIN_APPEND_ONLY: % on % is not allowed', TG_OP, TG_TABLE_NAME USING ERRCODE = '42501';
END $$;
REVOKE ALL ON FUNCTION public.admin_block_change() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER admin_account_events_append_only BEFORE UPDATE OR DELETE ON public.admin_account_events FOR EACH ROW EXECUTE FUNCTION public.admin_block_change();
CREATE TRIGGER admin_account_events_no_truncate BEFORE TRUNCATE ON public.admin_account_events FOR EACH STATEMENT EXECUTE FUNCTION public.admin_block_change();
CREATE TRIGGER admin_cohort_memberships_no_delete BEFORE DELETE ON public.admin_cohort_memberships FOR EACH ROW EXECUTE FUNCTION public.admin_block_change();
CREATE TRIGGER admin_cohort_memberships_no_truncate BEFORE TRUNCATE ON public.admin_cohort_memberships FOR EACH STATEMENT EXECUTE FUNCTION public.admin_block_change();

-- Deactivated accounts lose access to learner records at the database, even with a session that is still open.
CREATE FUNCTION public.account_access_blocked() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.admin_account_status s WHERE s.user_id = auth.uid() AND s.status = 'deactivated')
$$;
REVOKE ALL ON FUNCTION public.account_access_blocked() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.account_access_blocked() TO authenticated, service_role;

CREATE POLICY "deactivated accounts are blocked" ON public.w11_attempts AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w11_actions AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w11_evidence AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w11_reviews AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w11_reset_log AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w12_attempts AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.w12_reviews AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.assignments AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.projects AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.project_revisions AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.evidence_items AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.submissions AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.checkpoints AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.defense_records AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.stage_feedback AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.hidden_events AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.scenario_student_views AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.scenario_packages AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));
CREATE POLICY "deactivated accounts are blocked" ON public.audit_log AS RESTRICTIVE FOR ALL TO authenticated USING (NOT (SELECT public.account_access_blocked())) WITH CHECK (NOT (SELECT public.account_access_blocked()));

-- Week 11 reset history goes with the attempts it describes, so it cannot block a deliberate account deletion.
ALTER TABLE public.w11_reset_log
  DROP CONSTRAINT w11_reset_log_old_attempt_id_fkey,
  DROP CONSTRAINT w11_reset_log_new_attempt_id_fkey,
  ADD CONSTRAINT w11_reset_log_old_attempt_id_fkey FOREIGN KEY (old_attempt_id) REFERENCES public.w11_attempts(id) ON DELETE CASCADE,
  ADD CONSTRAINT w11_reset_log_new_attempt_id_fkey FOREIGN KEY (new_attempt_id) REFERENCES public.w11_attempts(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS w11_reset_log_old_attempt_idx ON public.w11_reset_log (old_attempt_id);
CREATE INDEX IF NOT EXISTS w11_reset_log_new_attempt_idx ON public.w11_reset_log (new_attempt_id);

CREATE FUNCTION public.admin_assert_admin(_actor uuid) RETURNS void LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF _actor IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _actor AND r.role::text = 'admin') THEN
    RAISE EXCEPTION 'ADMIN_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
END $$;

-- Record counts for one account ID. Works whether or not the account still exists.
CREATE FUNCTION public.admin_account_counts(_user uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  WITH w11 AS (SELECT id, updated_at, state_revision, text_revision FROM public.w11_attempts WHERE owner_user_id = _user),
       w12 AS (SELECT id, updated_at, text_revision FROM public.w12_attempts WHERE owner_user_id = _user),
       asg AS (SELECT id, state, updated_at FROM public.assignments WHERE user_id = _user),
       prj AS (SELECT id, updated_at, revision FROM public.projects WHERE owner_id = _user),
       refs AS (SELECT 'w12:' || id::text AS ref FROM w12 UNION ALL SELECT 'pki:' || id::text FROM prj)
  SELECT jsonb_build_object(
    'deleted', jsonb_build_object(
      'profile', (SELECT count(*) FROM public.profiles WHERE id = _user),
      'roles', (SELECT count(*) FROM public.user_roles WHERE user_id = _user),
      'w11_attempts', (SELECT count(*) FROM w11),
      'w11_evidence', (SELECT count(*) FROM public.w11_evidence e WHERE e.attempt_id IN (SELECT id FROM w11)),
      'w11_actions', (SELECT count(*) FROM public.w11_actions e WHERE e.attempt_id IN (SELECT id FROM w11)),
      'w11_reviews', (SELECT count(*) FROM public.w11_reviews e WHERE e.attempt_id IN (SELECT id FROM w11)),
      'w11_reset_log', (SELECT count(*) FROM public.w11_reset_log e WHERE e.old_attempt_id IN (SELECT id FROM w11) OR e.new_attempt_id IN (SELECT id FROM w11)),
      'w12_attempts', (SELECT count(*) FROM w12),
      'w12_reviews', (SELECT count(*) FROM public.w12_reviews e WHERE e.attempt_id IN (SELECT id FROM w12)),
      'pki_assignments', (SELECT count(*) FROM asg),
      'pki_projects', (SELECT count(*) FROM prj),
      'pki_project_revisions', (SELECT count(*) FROM public.project_revisions e WHERE e.owner_id = _user OR e.project_id IN (SELECT id FROM prj)),
      'pki_evidence_items', (SELECT count(*) FROM public.evidence_items e WHERE e.owner_id = _user OR e.project_id IN (SELECT id FROM prj)),
      'pki_submissions', (SELECT count(*) FROM public.submissions e WHERE e.owner_id = _user OR e.project_id IN (SELECT id FROM prj)),
      'pki_checkpoints', (SELECT count(*) FROM public.checkpoints e WHERE e.owner_id = _user OR e.project_id IN (SELECT id FROM prj)),
      'pki_defense_records', (SELECT count(*) FROM public.defense_records e WHERE e.owner_id = _user OR e.project_id IN (SELECT id FROM prj)),
      'pki_stage_feedback', (SELECT count(*) FROM public.stage_feedback e WHERE e.project_id IN (SELECT id FROM prj)),
      'pki_hidden_events', (SELECT count(*) FROM public.hidden_events e WHERE e.assignment_id IN (SELECT id FROM asg))
    ),
    'kept', jsonb_build_object(
      'archive_cohort_links', (SELECT count(*) FROM public.archive_cohort_links l WHERE l.owner_user_id = _user),
      'archive_link_history', (SELECT count(*) FROM public.archive_cohort_link_events l WHERE l.owner_user_id = _user),
      'archive_exports', (SELECT count(*) FROM public.archive_export_log l WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(l.record_refs) r WHERE r IN (SELECT ref FROM refs))),
      'pki_audit_log', (SELECT count(*) FROM public.audit_log l WHERE l.actor_id = _user OR l.project_id IN (SELECT id FROM prj) OR l.assignment_id IN (SELECT id FROM asg)),
      'cohort_memberships', (SELECT count(*) FROM public.admin_cohort_memberships m WHERE m.user_id = _user),
      'account_history', (SELECT count(*) FROM public.admin_account_events e WHERE e.account_id = _user)
    ),
    'blocking', jsonb_build_object(
      'defense_reviews_by_account', (SELECT count(*) FROM public.defense_records e WHERE e.reviewer_id = _user AND e.owner_id <> _user),
      'w12_sources_other_owner', (SELECT count(*) FROM public.w12_attempts e WHERE e.source_w11_attempt_id IN (SELECT id FROM w11) AND e.owner_user_id <> _user),
      'w11_supersedes_other_owner', (SELECT count(*) FROM public.w11_attempts e WHERE e.supersedes_attempt_id IN (SELECT id FROM w11) AND e.owner_user_id <> _user)
    ),
    'pki_active_assignments', (SELECT count(*) FROM asg WHERE state = 'active'),
    'marks', jsonb_build_object(
      'w11', (SELECT coalesce(extract(epoch FROM max(updated_at))::text, '') || ':' || coalesce(sum(state_revision + text_revision), 0)::text FROM w11),
      'w12', (SELECT coalesce(extract(epoch FROM max(updated_at))::text, '') || ':' || coalesce(sum(text_revision), 0)::text FROM w12),
      'pki', (SELECT coalesce(extract(epoch FROM max(updated_at))::text, '') || ':' || coalesce(sum(revision), 0)::text FROM prj),
      'asg', (SELECT coalesce(extract(epoch FROM max(updated_at))::text, '') FROM asg)
    )
  )
$$;

-- Everything a deletion decision rests on, with the reasons it is refused and a fingerprint of the state it was computed from.
CREATE FUNCTION public.admin_account_assessment(_actor uuid, _user uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  u record; _roles jsonb; _status text; _reason text; _changed timestamptz; _members jsonb; _counts jsonb; _block text[] := '{}'; _name text; _blocked boolean; _n bigint;
BEGIN
  SELECT id, email, banned_until, created_at, last_sign_in_at, raw_user_meta_data INTO u FROM auth.users WHERE id = _user;
  IF NOT FOUND THEN RETURN jsonb_build_object('exists', false); END IF;
  SELECT coalesce(nullif(p.display_name, ''), u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '') INTO _name
    FROM (SELECT 1) x LEFT JOIN public.profiles p ON p.id = _user;
  SELECT coalesce(jsonb_agg(r.role::text ORDER BY r.role::text), '[]'::jsonb) INTO _roles FROM public.user_roles r WHERE r.user_id = _user;
  SELECT t.status, t.reason, t.changed_at INTO _status, _reason, _changed FROM public.admin_account_status t WHERE t.user_id = _user;
  _status := coalesce(_status, 'active');
  SELECT coalesce(jsonb_agg(jsonb_build_object('cohort', m.cohort_code, 'title', c.title, 'status', m.status, 'note', m.note, 'verifiedAt', m.verified_at, 'updatedAt', m.updated_at) ORDER BY m.cohort_code), '[]'::jsonb)
    INTO _members FROM public.admin_cohort_memberships m JOIN public.archive_cohorts c ON c.code = m.cohort_code WHERE m.user_id = _user;
  _counts := public.admin_account_counts(_user);
  _blocked := coalesce(u.banned_until > now(), false);

  IF _user = _actor THEN _block := _block || 'SELF'::text; END IF;
  IF _roles ?| ARRAY['admin', 'instructor'] THEN _block := _block || 'PROTECTED_ROLE'::text; END IF;
  IF _status <> 'deactivated' THEN _block := _block || 'NOT_DEACTIVATED'::text; END IF;
  IF NOT _blocked THEN _block := _block || 'SIGNIN_NOT_BLOCKED'::text; END IF;
  SELECT count(*) INTO _n FROM public.admin_cohort_memberships m WHERE m.user_id = _user AND m.status <> 'recorded_in_error';
  IF _n = 0 THEN _block := _block || 'COHORT_UNKNOWN'::text; END IF;
  SELECT count(*) INTO _n FROM public.admin_cohort_memberships m WHERE m.user_id = _user AND m.status = 'active';
  IF _n > 0 THEN _block := _block || 'COHORT_ACTIVE'::text; END IF;
  SELECT coalesce(sum(value::bigint), 0) INTO _n FROM jsonb_each_text(_counts->'blocking');
  IF _n > 0 THEN _block := _block || 'REFERENCED_BY_OTHER_RECORDS'::text; END IF;
  IF u.email IS NULL OR u.email = '' THEN _block := _block || 'NO_EMAIL_IDENTITY'::text; END IF;

  RETURN jsonb_build_object(
    'exists', true,
    'account', jsonb_build_object('id', _user, 'email', u.email, 'name', _name, 'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at, 'signinBlocked', _blocked,
      'roles', _roles, 'status', _status, 'statusReason', coalesce(_reason, ''), 'statusChangedAt', _changed),
    'memberships', _members,
    'counts', _counts,
    'blockers', to_jsonb(_block),
    'fingerprint', encode(sha256(convert_to(jsonb_build_object('id', _user, 'email', u.email, 'roles', _roles, 'status', _status, 'signinBlocked', _blocked,
      'memberships', (SELECT coalesce(jsonb_agg(jsonb_build_object('c', m.cohort_code, 's', m.status) ORDER BY m.cohort_code), '[]'::jsonb) FROM public.admin_cohort_memberships m WHERE m.user_id = _user),
      'counts', _counts, 'blockers', to_jsonb(_block))::text, 'UTF8')), 'hex')
  );
END $$;

CREATE FUNCTION public.admin_directory(_actor uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM auth.users),
    'cohorts', (SELECT coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'title', c.title) ORDER BY c.code), '[]'::jsonb) FROM public.archive_cohorts c),
    'accounts', (SELECT coalesce(jsonb_agg(q.item ORDER BY q.email), '[]'::jsonb) FROM (
      SELECT u.email, jsonb_build_object(
        'id', u.id, 'email', u.email,
        'name', coalesce(nullif(p.display_name, ''), u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', ''),
        'createdAt', u.created_at, 'lastSignInAt', u.last_sign_in_at, 'signinBlocked', coalesce(u.banned_until > now(), false),
        'roles', coalesce((SELECT jsonb_agg(r.role::text ORDER BY r.role::text) FROM public.user_roles r WHERE r.user_id = u.id), '[]'::jsonb),
        'status', coalesce(s.status, 'active'),
        'memberships', coalesce((SELECT jsonb_agg(jsonb_build_object('cohort', m.cohort_code, 'status', m.status) ORDER BY m.cohort_code) FROM public.admin_cohort_memberships m WHERE m.user_id = u.id AND m.status <> 'recorded_in_error'), '[]'::jsonb),
        'w11Attempts', (SELECT count(*) FROM public.w11_attempts a WHERE a.owner_user_id = u.id),
        'w11Evidence', (SELECT count(*) FROM public.w11_evidence e JOIN public.w11_attempts a ON a.id = e.attempt_id WHERE a.owner_user_id = u.id),
        'w12Attempts', (SELECT count(*) FROM public.w12_attempts a WHERE a.owner_user_id = u.id),
        'pkiAssignments', (SELECT count(*) FROM public.assignments a WHERE a.user_id = u.id),
        'pkiActive', (SELECT count(*) FROM public.assignments a WHERE a.user_id = u.id AND a.state = 'active'),
        'pkiEvidence', (SELECT count(*) FROM public.evidence_items e WHERE e.owner_id = u.id),
        'pkiSubmissions', (SELECT count(*) FROM public.submissions e WHERE e.owner_id = u.id),
        'archiveLinks', (SELECT count(*) FROM public.archive_cohort_links l WHERE l.owner_user_id = u.id AND l.status = 'active')
      ) AS item
      FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id LEFT JOIN public.admin_account_status s ON s.user_id = u.id
      ORDER BY u.email LIMIT 5000) q),
    'recentDeletions', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', e.created_at, 'accountId', e.account_id, 'email', e.account_email, 'name', e.account_name, 'outcome', e.outcome) ORDER BY e.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.admin_account_events WHERE action = 'delete_account' AND outcome <> 'started' ORDER BY created_at DESC LIMIT 20) e)
  );
END $$;

CREATE FUNCTION public.admin_account_detail(_actor uuid, _user uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a jsonb;
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  a := public.admin_account_assessment(_actor, _user);
  IF NOT (a->>'exists')::boolean THEN RAISE EXCEPTION 'ADMIN_ACCOUNT_NOT_FOUND'; END IF;
  RETURN a || jsonb_build_object(
    'pki', (SELECT coalesce(jsonb_agg(jsonb_build_object('scenario', x.scenario_code, 'state', x.state, 'isTest', x.is_test, 'createdAt', x.created_at) ORDER BY x.created_at), '[]'::jsonb) FROM public.assignments x WHERE x.user_id = _user),
    'exports', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'at', l.created_at, 'scope', l.scope, 'cohort', l.cohort_code, 'sha256', l.archive_sha256, 'files', l.file_count) ORDER BY l.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.archive_export_log l2 WHERE EXISTS (SELECT 1 FROM jsonb_array_elements_text(l2.record_refs) r WHERE r IN (
          SELECT 'w12:' || id::text FROM public.w12_attempts WHERE owner_user_id = _user UNION ALL SELECT 'pki:' || id::text FROM public.projects WHERE owner_id = _user))
        ORDER BY l2.created_at DESC LIMIT 50) l),
    'history', (SELECT coalesce(jsonb_agg(jsonb_build_object('at', e.created_at, 'action', e.action, 'outcome', e.outcome, 'actor', e.actor_email, 'details', e.details) ORDER BY e.seq DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.admin_account_events WHERE account_id = _user ORDER BY seq DESC LIMIT 50) e)
  );
END $$;

CREATE FUNCTION public.admin_log_event(_actor uuid, _user uuid, _action text, _outcome text, _ref uuid, _details jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _id uuid; _email text; _name text;
BEGIN
  SELECT u.email, coalesce(nullif(p.display_name, ''), u.raw_user_meta_data->>'display_name', u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name', '')
    INTO _email, _name FROM auth.users u LEFT JOIN public.profiles p ON p.id = u.id WHERE u.id = _user;
  IF _email IS NULL AND _ref IS NOT NULL THEN
    SELECT e.account_email, e.account_name INTO _email, _name FROM public.admin_account_events e WHERE e.id = _ref;
  END IF;
  INSERT INTO public.admin_account_events (actor_id, actor_email, account_id, account_email, account_name, action, outcome, ref_event_id, details)
  VALUES (_actor, (SELECT email FROM auth.users WHERE id = _actor), _user, _email, _name, _action, _outcome, _ref, coalesce(_details, '{}'::jsonb))
  RETURNING id INTO _id;
  RETURN _id;
END $$;

CREATE FUNCTION public.admin_set_account_status(_actor uuid, _user uuid, _status text, _reason text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('admin_account:' || _user::text, 0));
  IF _status NOT IN ('active', 'deactivated') THEN RAISE EXCEPTION 'ADMIN_BAD_STATUS'; END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user) THEN RAISE EXCEPTION 'ADMIN_ACCOUNT_NOT_FOUND'; END IF;
  IF _reason IS NULL OR char_length(btrim(_reason)) < 5 OR char_length(_reason) > 1000 THEN RAISE EXCEPTION 'ADMIN_REASON_REQUIRED'; END IF;
  IF _status = 'deactivated' THEN
    IF _user = _actor THEN RAISE EXCEPTION 'ADMIN_SELF'; END IF;
    IF EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = _user AND r.role::text IN ('admin', 'instructor')) THEN RAISE EXCEPTION 'ADMIN_PROTECTED_ROLE'; END IF;
  END IF;
  INSERT INTO public.admin_account_status (user_id, status, reason, changed_by, changed_at) VALUES (_user, _status, btrim(_reason), _actor, now())
  ON CONFLICT (user_id) DO UPDATE SET status = EXCLUDED.status, reason = EXCLUDED.reason, changed_by = EXCLUDED.changed_by, changed_at = EXCLUDED.changed_at;
  RETURN public.admin_log_event(_actor, _user, CASE WHEN _status = 'deactivated' THEN 'deactivate' ELSE 'reactivate' END, 'ok', NULL, jsonb_build_object('reason', btrim(_reason)));
END $$;

-- Records whether the sign-in block at the authentication service succeeded. The block itself is applied by the server.
CREATE FUNCTION public.admin_record_signin_step(_actor uuid, _user uuid, _blocked boolean, _ok boolean, _ref uuid, _error text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  RETURN public.admin_log_event(_actor, _user, CASE WHEN _blocked THEN 'signin_block' ELSE 'signin_unblock' END, CASE WHEN _ok THEN 'ok' ELSE 'failed' END, _ref,
    CASE WHEN _ok THEN '{}'::jsonb ELSE jsonb_build_object('error', left(coalesce(_error, ''), 300)) END);
END $$;

CREATE FUNCTION public.admin_set_cohort_membership(_actor uuid, _user uuid, _cohort text, _status text, _note text) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _prev text;
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('admin_account:' || _user::text, 0));
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = _user) THEN RAISE EXCEPTION 'ADMIN_ACCOUNT_NOT_FOUND'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.archive_cohorts WHERE code = _cohort) THEN RAISE EXCEPTION 'ADMIN_COHORT_NOT_FOUND'; END IF;
  IF _status NOT IN ('active', 'completed', 'transferred', 'withdrawn', 'recorded_in_error') THEN RAISE EXCEPTION 'ADMIN_BAD_STATUS'; END IF;
  IF _note IS NULL OR char_length(btrim(_note)) < 5 OR char_length(_note) > 1000 THEN RAISE EXCEPTION 'ADMIN_NOTE_REQUIRED'; END IF;
  SELECT m.status INTO _prev FROM public.admin_cohort_memberships m WHERE m.user_id = _user AND m.cohort_code = _cohort;
  INSERT INTO public.admin_cohort_memberships (user_id, cohort_code, status, note, verified_by, updated_by) VALUES (_user, _cohort, _status, btrim(_note), _actor, _actor)
  ON CONFLICT (user_id, cohort_code) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_by = EXCLUDED.updated_by, updated_at = now();
  RETURN public.admin_log_event(_actor, _user, 'cohort_membership', 'ok', NULL, jsonb_build_object('cohort', _cohort, 'status', _status, 'previousStatus', _prev, 'note', btrim(_note)));
END $$;

CREATE FUNCTION public.admin_account_preview(_actor uuid, _user uuid) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = '' AS $$
DECLARE a jsonb;
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  a := public.admin_account_assessment(_actor, _user);
  IF NOT (a->>'exists')::boolean THEN RAISE EXCEPTION 'ADMIN_ACCOUNT_NOT_FOUND'; END IF;
  RETURN a;
END $$;

-- Final server-side gate before an account is removed. Raises unless every condition holds; records the attempt.
CREATE FUNCTION public.admin_begin_account_deletion(_actor uuid, _user uuid, _fingerprint text, _typed text, _att jsonb) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE a jsonb; _on date; _type text; _ref jsonb;
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  PERFORM pg_advisory_xact_lock(hashtextextended('admin_account:' || _user::text, 0));
  a := public.admin_account_assessment(_actor, _user);
  IF NOT (a->>'exists')::boolean THEN RAISE EXCEPTION 'ADMIN_ACCOUNT_NOT_FOUND'; END IF;
  IF jsonb_array_length(a->'blockers') > 0 THEN
    RAISE EXCEPTION 'ADMIN_DELETE_BLOCKED:%', (SELECT string_agg(x, ',') FROM jsonb_array_elements_text(a->'blockers') x);
  END IF;
  IF _fingerprint IS NULL OR a->>'fingerprint' <> _fingerprint THEN RAISE EXCEPTION 'ADMIN_PREVIEW_STALE'; END IF;
  IF _typed IS NULL OR _typed <> 'DELETE ' || (a->'account'->>'email') THEN RAISE EXCEPTION 'ADMIN_CONFIRM_MISMATCH'; END IF;

  IF _att IS NULL OR jsonb_typeof(_att) <> 'object' THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INCOMPLETE'; END IF;
  IF _att->'allArchived' IS DISTINCT FROM 'true'::jsonb OR _att->'noOtherAssignment' IS DISTINCT FROM 'true'::jsonb OR _att->'irreversible' IS DISTINCT FROM 'true'::jsonb THEN
    RAISE EXCEPTION 'ADMIN_ATTESTATION_INCOMPLETE';
  END IF;
  IF (a->'counts'->>'pki_active_assignments')::bigint > 0 AND _att->'activePkiFinished' IS DISTINCT FROM 'true'::jsonb THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INCOMPLETE'; END IF;
  IF coalesce(_att->>'verifiedOn', '') !~ '^\d{4}-\d{2}-\d{2}$' THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INVALID:date'; END IF;
  BEGIN
    _on := (_att->>'verifiedOn')::date;
  EXCEPTION WHEN others THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INVALID:date';
  END;
  IF _on < DATE '2024-01-01' OR _on > (now() AT TIME ZONE 'UTC')::date + 1 THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INVALID:date'; END IF;
  IF char_length(btrim(coalesce(_att->>'note', ''))) < 10 OR char_length(_att->>'note') > 1000 THEN RAISE EXCEPTION 'ADMIN_ATTESTATION_INVALID:note'; END IF;
  _type := _att->>'refType';
  IF _type = 'export' THEN
    IF coalesce(_att->>'exportId', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' OR coalesce(_att->>'checksum', '') !~* '^[0-9a-f]{64}$' THEN RAISE EXCEPTION 'ADMIN_ARCHIVE_REF_INVALID'; END IF;
    IF NOT EXISTS (SELECT 1 FROM public.archive_export_log l WHERE l.id = (_att->>'exportId')::uuid AND lower(l.archive_sha256) = lower(_att->>'checksum')) THEN RAISE EXCEPTION 'ADMIN_ARCHIVE_REF_INVALID'; END IF;
    _ref := jsonb_build_object('refType', 'export', 'exportId', lower(_att->>'exportId'), 'checksum', lower(_att->>'checksum'));
  ELSIF _type = 'manual' THEN
    IF char_length(btrim(coalesce(_att->>'manualRef', ''))) < 5 OR char_length(_att->>'manualRef') > 500 THEN RAISE EXCEPTION 'ADMIN_ARCHIVE_REF_INVALID'; END IF;
    _ref := jsonb_build_object('refType', 'manual', 'manualRef', btrim(_att->>'manualRef'));
  ELSE
    RAISE EXCEPTION 'ADMIN_ARCHIVE_REF_INVALID';
  END IF;

  RETURN public.admin_log_event(_actor, _user, 'delete_account', 'started', NULL, jsonb_build_object(
    'archiveReference', _ref, 'verifiedOn', _att->>'verifiedOn', 'note', btrim(_att->>'note'),
    'confirmed', jsonb_build_object('allArchived', true, 'noOtherAssignment', true, 'irreversible', true, 'activePkiFinished', coalesce(_att->'activePkiFinished' = 'true'::jsonb, false), 'typedIdentity', true),
    'memberships', a->'memberships', 'roles', a->'account'->'roles', 'recordsAtDeletion', a->'counts'->'deleted', 'recordsKept', a->'counts'->'kept', 'fingerprint', a->>'fingerprint'));
END $$;

-- Records what actually happened. The outcome is read from the database, never taken from the caller.
CREATE FUNCTION public.admin_finish_account_deletion(_actor uuid, _event uuid, _error text) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE _account uuid; _still boolean; _remaining bigint; _outcome text; _counts jsonb; _done_outcome text; _done_details jsonb;
BEGIN
  PERFORM public.admin_assert_admin(_actor);
  SELECT e.account_id INTO _account FROM public.admin_account_events e WHERE e.id = _event AND e.action = 'delete_account' AND e.outcome = 'started' AND e.actor_id = _actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'ADMIN_EVENT_NOT_FOUND'; END IF;
  SELECT e.outcome, e.details INTO _done_outcome, _done_details FROM public.admin_account_events e WHERE e.ref_event_id = _event AND e.action = 'delete_account' LIMIT 1;
  IF FOUND THEN RETURN jsonb_build_object('outcome', _done_outcome, 'remaining', coalesce((_done_details->>'remainingRecords')::bigint, 0)); END IF;
  _still := EXISTS (SELECT 1 FROM auth.users WHERE id = _account);
  _counts := public.admin_account_counts(_account);
  SELECT coalesce(sum(value::bigint), 0) INTO _remaining FROM jsonb_each_text(_counts->'deleted');
  _outcome := CASE WHEN _still THEN 'failed' WHEN _remaining > 0 THEN 'partial' ELSE 'deleted' END;
  PERFORM public.admin_log_event(_actor, _account, 'delete_account', _outcome, _event, jsonb_build_object(
    'accountStillExists', _still, 'remainingRecords', _remaining, 'remaining', _counts->'deleted', 'recordsKept', _counts->'kept', 'error', left(coalesce(_error, ''), 300)));
  RETURN jsonb_build_object('outcome', _outcome, 'remaining', _remaining);
END $$;

REVOKE ALL ON FUNCTION public.admin_assert_admin(uuid), public.admin_account_counts(uuid), public.admin_account_assessment(uuid, uuid), public.admin_directory(uuid),
  public.admin_account_detail(uuid, uuid), public.admin_log_event(uuid, uuid, text, text, uuid, jsonb), public.admin_set_account_status(uuid, uuid, text, text),
  public.admin_record_signin_step(uuid, uuid, boolean, boolean, uuid, text), public.admin_set_cohort_membership(uuid, uuid, text, text, text),
  public.admin_account_preview(uuid, uuid), public.admin_begin_account_deletion(uuid, uuid, text, text, jsonb), public.admin_finish_account_deletion(uuid, uuid, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_directory(uuid), public.admin_account_detail(uuid, uuid), public.admin_set_account_status(uuid, uuid, text, text),
  public.admin_record_signin_step(uuid, uuid, boolean, boolean, uuid, text), public.admin_set_cohort_membership(uuid, uuid, text, text, text),
  public.admin_account_preview(uuid, uuid), public.admin_begin_account_deletion(uuid, uuid, text, text, jsonb), public.admin_finish_account_deletion(uuid, uuid, text)
  TO service_role;