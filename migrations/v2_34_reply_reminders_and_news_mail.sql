-- ============================================================================
-- v2_34_reply_reminders_and_news_mail.sql(#241、2026-12-25 の会議)
-- 目的: 支え手への返事のリマインドと、お知らせのメールを、同じ人に 2 通送らないための記録を持つ。
--   - reply_reminders: 「24 時間返事がない」の知らせを送ったやりとり(1 回だけ送る)。メッセージが消えると一緒に消える
--     (やりとりは通信の秘密なので、退会で messages を消したら、その記録も残さない)
--   - reply_reminder_mails: その日にリマインドを送った宛先(1 日 1 通まで)。アドレスは書かず HMAC だけ。7 日たった行は毎日の処理が消す
--   - open_reply_waits: 支え手の返事を待っているやりとりと、いつから待っているか。やりとりの文は返さない
--   - news_mailings・news_mail_recipients: お知らせごとに、だれに送るか・だれに送ったか。1 つのお知らせに 1 回だけ作れる。
--     アドレスは書かない(送るときに Auth から読む)
--   - queue_news_mail・claim_news_mail: 宛先をまとめて作る・送る分を 1 回だけ取り出す
-- 返信率などの数は作らない。プライバシーポリシー 第11条1項で「利用者間のやりとりは、統計情報の作成に利用しません」と約束している
-- 実行場所と順番: v2_33 のあと。**アプリより先に流す**(先にアプリを出すと、支える側のホームとやりとりの一覧が開かない)。
--   前の版のアプリには影響しない。何度流しても同じ結果
-- 影響: 表を 4 つと関数を 3 つ足すだけ。今ある表と行は変えない
-- 戻し方: アプリを前の版に戻してから、
--   DROP FUNCTION claim_news_mail(uuid, integer), queue_news_mail(uuid, text, uuid, uuid[]), open_reply_waits(uuid[]);
--   DROP TABLE news_mail_recipients, news_mailings, reply_reminder_mails, reply_reminders;
--   (だれに送ったかの記録が消えるので、流し直したあとは、前に送ったお知らせをもう一度送れてしまう)
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS reply_reminders (
  offer_id    uuid NOT NULL REFERENCES offers(id) ON DELETE CASCADE,
  -- 返事を待っている最初のメッセージ
  message_id  uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  reminded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (offer_id, message_id)
);
CREATE INDEX IF NOT EXISTS idx_reply_reminders_message ON reply_reminders (message_id);
COMMENT ON TABLE reply_reminders IS '24 時間返事がないことを支え手に知らせたやりとり。同じ待ちを 2 回知らせないため(#241)';

CREATE TABLE IF NOT EXISTS reply_reminder_mails (
  -- 日本時間の日付
  sent_on    date NOT NULL,
  address_key text NOT NULL,
  claimed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sent_on, address_key)
);
COMMENT ON TABLE reply_reminder_mails IS '返事のリマインドを、1 つの宛先に 1 日 1 通までにするための記録。address_key はアドレスの HMAC(#241)';

CREATE TABLE IF NOT EXISTS news_mailings (
  news_post_id uuid PRIMARY KEY REFERENCES news_posts(id) ON DELETE CASCADE,
  audience     text NOT NULL CHECK (audience IN ('OPTED_IN', 'ALL')),
  created_by   uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE news_mailings IS 'お知らせのメール。1 つのお知らせに 1 回だけ(#241)';

CREATE TABLE IF NOT EXISTS news_mail_recipients (
  news_post_id uuid NOT NULL REFERENCES news_mailings(news_post_id) ON DELETE CASCADE,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- PENDING = これから / SENDING = 送り始めた(ここで止まった行は、届いたか分からないので送り直さない) /
  -- SENT = 送った / FAILED = 送れなかったか、届いたか分からない / SKIPPED = 送る前に退会した・受け取りをやめた・アドレスがなくなった
  state        text NOT NULL DEFAULT 'PENDING' CHECK (state IN ('PENDING', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
  attempted_at timestamptz,
  PRIMARY KEY (news_post_id, user_id)
);
CREATE INDEX IF NOT EXISTS idx_news_mail_recipients_user ON news_mail_recipients (user_id);
CREATE INDEX IF NOT EXISTS idx_news_mail_recipients_pending ON news_mail_recipients (news_post_id) WHERE state = 'PENDING';
COMMENT ON TABLE news_mail_recipients IS 'お知らせのメールの宛先と、送ったかどうか。アドレスは書かない(#241)';

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['reply_reminders', 'reply_reminder_mails', 'news_mailings', 'news_mail_recipients'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE %I FROM anon, authenticated', t);
    EXECUTE format('GRANT ALL ON TABLE %I TO service_role', t);
  END LOOP;
END;
$$;

-- 支え手の返事を待っているやりとり。選ばれた支え手(offers)ごとに 1 行。
-- 最後に支え手の側が書いたとき、または解決を報告したときより後の、相談する側の最初のメッセージから数える。あとから招かれた支え手は、選ばれたときから数える。
-- どちらの側が書いたかの見分け方は、画面の「あなたの番」(src/lib/server/lastMessages.ts)と同じ
CREATE OR REPLACE FUNCTION open_reply_waits(p_case_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  offer_id uuid,
  case_id uuid,
  message_id uuid,
  waiting_since timestamptz,
  supporter_kind text,
  supporter_user_id uuid,
  created_by_user_id uuid,
  supporter_organization_id uuid
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT o.id, c.id, w.id, greatest(w.created_at, o.accepted_at), o.supporter_kind, o.supporter_user_id, o.created_by_user_id, o.supporter_organization_id
  FROM cases c
  JOIN offers o ON o.case_id = c.id AND o.status = 'ACCEPTED'
  CROSS JOIN LATERAL (
    SELECT m.id, m.created_at
    FROM messages m
    WHERE m.case_id = c.id AND m.message_type = 'USER' AND m.sender_role_snapshot IS DISTINCT FROM 'SUPPORTER'
      AND m.created_at > greatest(
        '-infinity'::timestamptz,
        c.supporter_resolved_at,
        (SELECT max(s.created_at) FROM messages s WHERE s.case_id = c.id AND s.message_type = 'USER' AND s.sender_role_snapshot = 'SUPPORTER')
      )
    ORDER BY m.created_at, m.id
    LIMIT 1
  ) w
  WHERE c.status = 'MATCHED' AND c.consultee_withdrawn_at IS NULL AND (p_case_ids IS NULL OR c.id = ANY (p_case_ids))
  ORDER BY o.id
$$;

-- お知らせのメールの宛先を、ひとまとまりで作る。もう作ってあるとき・公開していないときは何もせず false
CREATE OR REPLACE FUNCTION queue_news_mail(p_post_id uuid, p_audience text, p_actor uuid, p_user_ids uuid[])
RETURNS boolean
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  INSERT INTO news_mailings (news_post_id, audience, created_by)
  SELECT id, p_audience, p_actor FROM news_posts WHERE id = p_post_id AND status = 'PUBLISHED'
  ON CONFLICT (news_post_id) DO NOTHING;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  INSERT INTO news_mail_recipients (news_post_id, user_id)
  SELECT p_post_id, u FROM (SELECT DISTINCT unnest(p_user_ids) AS u) x;
  RETURN true;
END;
$$;

-- 送る分を取り出す。取り出した行は SENDING になり、同時に動く処理にも、やり直しにも、もう一度は渡らない。公開をやめたお知らせの分は渡さない
CREATE OR REPLACE FUNCTION claim_news_mail(p_post_id uuid, p_limit integer)
RETURNS TABLE (user_id uuid)
LANGUAGE sql
SET search_path = public
AS $$
  UPDATE news_mail_recipients r
  SET state = 'SENDING', attempted_at = now()
  FROM (
    SELECT n.news_post_id, n.user_id
    FROM news_mail_recipients n
    JOIN news_posts p ON p.id = n.news_post_id AND p.status = 'PUBLISHED'
    WHERE n.news_post_id = p_post_id AND n.state = 'PENDING'
    ORDER BY n.user_id
    LIMIT p_limit
    FOR UPDATE OF n SKIP LOCKED
  ) x
  WHERE r.news_post_id = x.news_post_id AND r.user_id = x.user_id
  RETURNING r.user_id
$$;

REVOKE ALL ON FUNCTION open_reply_waits(uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION queue_news_mail(uuid, text, uuid, uuid[]) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION claim_news_mail(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION open_reply_waits(uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION queue_news_mail(uuid, text, uuid, uuid[]) TO service_role;
GRANT EXECUTE ON FUNCTION claim_news_mail(uuid, integer) TO service_role;

COMMIT;
