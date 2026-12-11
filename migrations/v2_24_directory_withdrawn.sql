-- ============================================================================
-- v2_24_directory_withdrawn.sql(#193、2026-12-11)
-- 目的: 掲載台帳の行の公開の状態(directory_entries.visibility)に「取り下げ」WITHDRAWN を足す。
--   前に取り込んだ行が、掲載台帳の書き出しで公開できなくなったとき(名寄せで組の key でなくなった行の墓標など)に、
--   取り込み(scripts/import-directory-entries.mts)が付け、また公開できるようになれば PUBLIC に戻す。
--   掲載台帳を読む所(提案・分野を問わない窓口・団体の検索・運営から伝える・match_directory_by_*)はどれも PUBLIC の行だけを読むので、
--   取り下げた行はどこにも出ない。
--   前は公開できなくなった行の相談の受け方を UNKNOWN に戻すだけで、窓口の行は相談の受け方を見ずに種類と地域で引くため、
--   名寄せで外した窓口の行が提案の候補に残っていた(12-11 に Staging で 49 行)。
--   掲載停止(HIDDEN、人が決める)と分けるのは、HIDDEN は取り込みで PUBLIC に戻さない決まりだから。決まりは src/lib/domain/directoryImport.ts。
-- 実行場所: v2_23 のあと。Staging で確かめてから本番(本番は v2 の画面に切り替えるときに続けて流す)。
--   CHECK の値を足すだけで、行は変えない。何度流しても同じ結果になる。取り込みで WITHDRAWN を付けるのはこのあと。
-- 戻し方:
--   UPDATE directory_entries SET visibility = 'PUBLIC' WHERE visibility = 'WITHDRAWN';
--   ALTER TABLE directory_entries DROP CONSTRAINT IF EXISTS directory_entries_visibility_check;
--   ALTER TABLE directory_entries ADD CONSTRAINT directory_entries_visibility_check CHECK (visibility IN ('PUBLIC', 'HIDDEN'));
--   (戻すと取り下げた行がまた候補に入る。相談の受け方は UNKNOWN のままなので、民間の団体の行は候補に入らない)
-- ============================================================================

BEGIN;

ALTER TABLE directory_entries DROP CONSTRAINT IF EXISTS directory_entries_visibility_check;
ALTER TABLE directory_entries ADD CONSTRAINT directory_entries_visibility_check
    CHECK (visibility IN ('PUBLIC', 'HIDDEN', 'WITHDRAWN'));

COMMENT ON COLUMN directory_entries.visibility IS
    'PUBLIC=公開 / HIDDEN=掲載停止(人が決める。取り込みで戻さない) / WITHDRAWN=取り下げ(書き出しで公開できなくなった行に取り込みが付け、また公開できれば戻す。#193)';

COMMIT;
