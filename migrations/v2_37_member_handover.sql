-- ============================================================================
-- v2_37_member_handover.sql(公開前の点検、2026-12-28)
-- 目的: 団体を離れた人に、相談の担当・申し出の受け持ち・招待を残さない。
--   - hand_over_member_work: 離れた人が担当していた会社・地域の相談と代理の相談、受け持っていた申し出を、残る管理の人に替える。
--     替える先は、退会のとき(v2_29)と同じ、いちばん前からいる管理の人
--   - settle_membership_change: 所属が LEFT になったら上を呼ぶ。管理の人でなくなったら、その人が出した返事待ちの招待を取り消す。
--     所属の行の trigger なので、団体から外すときも退会のときも、所属が変わるのと同じトランザクションで片付く
--   - accept_organization_invitation: 招待を受ける。招待を先に取り、取れたときだけ所属を入れる。取り消しと重なっても、取り消した招待では入れない
-- 実行場所と順番: v2_36 のあと。**アプリより先に流す**(先にアプリを出すと、団体への招待を受けられない)。
--   前の版のアプリは、そのまま動く(前の版で外しても引き継ぐ)。何度流しても同じ結果
-- 影響: 関数を 3 つと trigger を 1 つ足す。最後に、すでにずれている行を直す。流す前に件数を見る:
--   外れた人が担当の相談: SELECT count(*) FROM cases c WHERE c.consultee_withdrawn_at IS NULL AND c.assignee_user_id IS NOT NULL
--     AND coalesce(c.subject_organization_id, CASE WHEN c.owner_user_id IS NULL THEN c.proxy_organization_id END) IS NOT NULL
--     AND NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.user_id = c.assignee_user_id AND m.status IN ('ACTIVE', 'SUSPENDED')
--       AND m.organization_id = coalesce(c.subject_organization_id, c.proxy_organization_id));
-- 戻し方: アプリを前の版に戻してから、DROP FUNCTION accept_organization_invitation(uuid, uuid); DROP TRIGGER settle_membership_change ON organization_memberships; DROP FUNCTION settle_membership_change(), hand_over_member_work(uuid, uuid);
--   替えた相談と申し出は audit_logs の organization.work_handover に、前の人・次の人・番号が残る(行を戻すときはここから手で戻す)
-- ============================================================================

BEGIN;

CREATE OR REPLACE FUNCTION hand_over_member_work(p_organization_id uuid, p_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  heir uuid;
  own_cases uuid[];
  own_offers uuid[];
BEGIN
  -- 団体ごとに 1 つずつ進める。次の管理の人が同時に離れる途中だと、その人に渡したまま残る。
  -- 鍵は、退会(withdraw_person)と最後の管理の人を外せない決まりが使うものと同じ
  PERFORM pg_advisory_xact_lock(hashtextextended(p_organization_id::text, 0));

  -- 相談する側: 会社・地域の相談と、本人が引き継ぐ前の代理の相談(終わった相談も替える。退会のときと同じ)
  SELECT coalesce(array_agg(id), '{}') INTO own_cases FROM cases
  WHERE (assignee_user_id = p_user_id OR owner_user_id = p_user_id) AND consultee_withdrawn_at IS NULL
    AND coalesce(subject_organization_id, CASE WHEN owner_user_id IS NULL THEN proxy_organization_id END) = p_organization_id;
  -- 支える側: 終わっていない相談の申し出だけ。終わった相談は、支えた人の記録として残す。招かれたまま(INVITED)の行の人は、招いた側の人なので触らない
  SELECT coalesce(array_agg(o.id), '{}') INTO own_offers FROM offers o JOIN cases c ON c.id = o.case_id
  WHERE o.supporter_organization_id = p_organization_id AND o.supporter_user_id = p_user_id
    AND o.status IN ('PENDING', 'ACCEPTED') AND c.status IN ('OPEN', 'MATCHED');
  IF cardinality(own_cases) = 0 AND cardinality(own_offers) = 0 THEN
    RETURN;
  END IF;

  SELECT m.user_id INTO heir FROM organization_memberships m JOIN users u ON u.id = m.user_id
  WHERE m.organization_id = p_organization_id AND m.user_id <> p_user_id AND m.role = 'OWNER' AND m.status = 'ACTIVE'
    AND u.withdrawn_at IS NULL AND u.is_suspended IS NOT TRUE
  ORDER BY coalesce(m.joined_at, m.created_at), m.id LIMIT 1;
  -- 引き継ぐ人がいない(閉じた団体)。退会の関数が別に片付けるので、ここでは変えない
  IF heir IS NULL THEN
    RETURN;
  END IF;

  PERFORM 1 FROM cases WHERE id = ANY (own_cases) OR id IN (SELECT case_id FROM offers WHERE id = ANY (own_offers)) ORDER BY id FOR UPDATE;
  -- 出した人の欄も替える(知らせの宛先になる。残すと、外れた人に届き続ける)
  UPDATE cases c
  SET assignee_user_id = CASE WHEN c.assignee_user_id = p_user_id THEN heir ELSE c.assignee_user_id END,
      owner_user_id = CASE WHEN c.owner_user_id = p_user_id THEN coalesce(nullif(c.assignee_user_id, p_user_id), heir) ELSE c.owner_user_id END
  WHERE c.id = ANY (own_cases);
  -- 申し出た人(created_by_user_id)は、社会貢献の記録のために残す。空の古い申し出では、受け持っていた人が申し出た人にあたる
  UPDATE offers SET supporter_user_id = heir, created_by_user_id = coalesce(created_by_user_id, supporter_user_id) WHERE id = ANY (own_offers) AND supporter_user_id = p_user_id;

  INSERT INTO audit_logs (actor_user_id, organization_id, action, target_table, target_id, metadata)
  VALUES (NULL, p_organization_id, 'organization.work_handover', 'users', p_user_id,
          jsonb_build_object('from', p_user_id, 'to', heir, 'case_ids', to_jsonb(own_cases), 'offer_ids', to_jsonb(own_offers)));
END;
$$;

CREATE OR REPLACE FUNCTION settle_membership_change()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.role = 'OWNER' AND OLD.status = 'ACTIVE' AND (NEW.role <> 'OWNER' OR NEW.status <> 'ACTIVE') THEN
    UPDATE organization_invitations SET status = 'CANCELLED', updated_at = now()
    WHERE organization_id = NEW.organization_id AND invited_by_user_id = NEW.user_id AND status = 'PENDING';
  END IF;
  IF OLD.status <> 'LEFT' AND NEW.status = 'LEFT' THEN
    PERFORM hand_over_member_work(NEW.organization_id, NEW.user_id);
  END IF;
  RETURN NULL;
END;
$$;
COMMENT ON FUNCTION settle_membership_change() IS '団体を離れた人の担当を次の管理の人に替え、管理の人でなくなった人の招待を取り消す';

DROP TRIGGER IF EXISTS settle_membership_change ON organization_memberships;
CREATE TRIGGER settle_membership_change AFTER UPDATE OF role, status ON organization_memberships
  FOR EACH ROW EXECUTE FUNCTION settle_membership_change();

-- ---------------------------------------------------------------------------
-- 招待を受ける。招待のアドレスの持ち主か・同意と年齢は、API が確かめてから呼ぶ。返すもの: { ok } / { error: NOT_FOUND }
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION accept_organization_invitation(p_invitation_id uuid, p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  taken organization_invitations%ROWTYPE;
BEGIN
  UPDATE organization_invitations SET status = 'ACCEPTED', accepted_by_user_id = p_user_id, accepted_at = now(), updated_at = now()
  WHERE id = p_invitation_id AND status = 'PENDING' AND expires_at > now()
  RETURNING * INTO taken;
  IF taken.id IS NULL THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;
  -- もうメンバーの人は、そのまま(役割は変えない)
  INSERT INTO organization_memberships (organization_id, user_id, role, status, joined_at)
  VALUES (taken.organization_id, p_user_id, taken.role, 'ACTIVE', now())
  ON CONFLICT DO NOTHING;
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION accept_organization_invitation(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION accept_organization_invitation(uuid, uuid) TO service_role;
REVOKE ALL ON FUNCTION settle_membership_change() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION hand_over_member_work(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION hand_over_member_work(uuid, uuid) TO service_role;

-- ---------------------------------------------------------------------------
-- すでにずれている行を直す
-- ---------------------------------------------------------------------------
-- 期限の切れた招待。期限のない招待は、受ける側に出ず受けることもできない
UPDATE organization_invitations SET status = 'EXPIRED', updated_at = now() WHERE status = 'PENDING' AND (expires_at IS NULL OR expires_at <= now());
-- いまは管理の人でない人が出した招待
UPDATE organization_invitations i SET status = 'CANCELLED', updated_at = now()
WHERE i.status = 'PENDING' AND i.invited_by_user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = i.organization_id AND m.user_id = i.invited_by_user_id AND m.role = 'OWNER' AND m.status = 'ACTIVE');
-- 団体を離れた人が担当・受け持ちのまま残っている相談と申し出
SELECT hand_over_member_work(w.organization_id, w.user_id)
FROM (
  SELECT coalesce(c.subject_organization_id, CASE WHEN c.owner_user_id IS NULL THEN c.proxy_organization_id END) AS organization_id, p.user_id
  FROM cases c CROSS JOIN LATERAL (VALUES (c.assignee_user_id), (c.owner_user_id)) AS p (user_id)
  WHERE c.consultee_withdrawn_at IS NULL
  UNION
  SELECT o.supporter_organization_id, o.supporter_user_id FROM offers o WHERE o.status IN ('PENDING', 'ACCEPTED')
) AS w
WHERE w.organization_id IS NOT NULL AND w.user_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = w.organization_id AND m.user_id = w.user_id AND m.status IN ('ACTIVE', 'SUSPENDED'));

COMMIT;
