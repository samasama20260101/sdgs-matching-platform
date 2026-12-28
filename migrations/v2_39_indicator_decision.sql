-- ============================================================================
-- v2_39_indicator_decision.sql(公開前の点検、2026-12-28)
-- 目的: 運営の指標の仕分けを、decide_case_indicator の 1 か所で行う。
--   - 確定の取り消し(UNDO)を足す。確定した指標を、だれが挙げたものでも「確かめ待ち」に戻す。戻したあとは、もう一度確定するか、外せる
--   - 指標を決めるのと、解決済みの相談の社会貢献の記録の付け直し(record_case_resolution)を、1 つのトランザクションで行う。
--     付け直しに失敗したら、指標も元のまま。相談の行に鍵をかけるので、続けて押しても訂正の行が二重に入らない
--   contributions は追記だけのまま。取り消した分は、CORRECTION の行(点は差し引き、指標は残ったもの)で表す
-- 実行場所と順番: v2_38 のあと。**アプリより先に流す**(先にアプリを出すと、運営の指標の仕分けで、確定も外すこともできない)。
--   前の版のアプリは、そのまま動く。何度流しても同じ結果
-- 影響: 関数を 1 つ足すだけ。表も行も変えない
-- 戻し方: アプリを前の版に戻してから、DROP FUNCTION decide_case_indicator(uuid, text, text, uuid);
-- ============================================================================

BEGIN;

-- 番号が相談の種類の選択肢にあるかは、呼ぶ側(src/app/api/admin/indicators/route.ts)が先に確かめる。
-- 返すもの: {"changed": 変えた行の数} か {"error": "NOT_FOUND"}
CREATE OR REPLACE FUNCTION decide_case_indicator(p_case_id uuid, p_code text, p_decision text, p_admin_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  case_status text;
  changed integer;
BEGIN
  SELECT status INTO case_status FROM cases WHERE id = p_case_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('error', 'NOT_FOUND');
  END IF;

  IF p_decision = 'ADD' THEN
    INSERT INTO case_indicators (case_id, indicator_code, source, status, decided_by_user_id, decided_at)
    VALUES (p_case_id, p_code, 'ADMIN', 'CONFIRMED', p_admin_id, now())
    ON CONFLICT (case_id, indicator_code, source)
    DO UPDATE SET status = 'CONFIRMED', decided_by_user_id = p_admin_id, decided_at = now();
  ELSIF p_decision IN ('CONFIRM', 'REJECT') THEN
    -- 同じ番号の候補(AI・v2 の初めの本人・取り消して戻したもの)をまとめて決める
    UPDATE case_indicators
    SET status = CASE p_decision WHEN 'CONFIRM' THEN 'CONFIRMED' ELSE 'REJECTED' END, decided_by_user_id = p_admin_id, decided_at = now()
    WHERE case_id = p_case_id AND indicator_code = p_code AND status = 'PROPOSED';
  ELSIF p_decision = 'UNDO' THEN
    UPDATE case_indicators
    SET status = 'PROPOSED', decided_by_user_id = NULL, decided_at = NULL
    WHERE case_id = p_case_id AND indicator_code = p_code AND status = 'CONFIRMED';
  ELSE
    RAISE EXCEPTION 'decide_case_indicator: 知らない操作 %', p_decision;
  END IF;
  GET DIAGNOSTICS changed = ROW_COUNT;

  IF case_status = 'RESOLVED' THEN
    PERFORM record_case_resolution(p_case_id);
  END IF;
  RETURN jsonb_build_object('changed', changed);
END;
$$;
COMMENT ON FUNCTION decide_case_indicator(uuid, text, text, uuid) IS '運営が指標を確定する・外す・足す・確定を取り消す。解決済みの相談は、社会貢献の記録も同時に付け直す';
REVOKE ALL ON FUNCTION decide_case_indicator(uuid, text, text, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION decide_case_indicator(uuid, text, text, uuid) TO service_role;

COMMIT;
