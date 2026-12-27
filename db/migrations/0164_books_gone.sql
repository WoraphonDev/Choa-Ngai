-- 0164 แถวที่หายจากบัญชีของผู้ให้บริการถาวร ไม่ทำให้การเทียบยอดค้าง (KickRent รอบ 2 · สเปกข้อ 3.15)
--   รอบที่อ่านครบตามจำนวนที่ผู้ให้บริการบอก แต่ขาดแถวที่เคยเห็น (0156):
--     เงินเข้าและการคืน   ถามด้วยเลขของแถวนั้น (server/pay/books.js) ไม่มีแล้ว = หายจริง จดไว้ที่แถว ไม่นับว่าอ่านไม่ครบอีก แล้วเทียบต่อตามทางเดิม
--     ชนิดอื่น            ถามด้วยเลขไม่ได้: ขาด 2 รอบติดกัน (รอบละวัน) = หาย และแจ้งทีมงาน สถานะโต้แย้งของเงินก้อนนั้นไม่เปลี่ยน
--   ขาดพร้อมกันเกิน 20 แถว หรือได้ไม่ครบจำนวน = นับว่าอ่านไม่ครบเหมือนเดิม · กลับมาเมื่อไร เลิกจดว่าหาย
--   ลำดับการล็อก: รอบเทียบยอดก่อน แล้วแถวในบัญชี (0125)

BEGIN;

ALTER TABLE pay.provider_transactions ADD COLUMN gone_at timestamptz, ADD COLUMN missed_run_id uuid REFERENCES pay.book_runs (id) ON DELETE RESTRICT;
CREATE INDEX provider_transactions_gone_idx ON pay.provider_transactions (provider, mode) WHERE gone_at IS NOT NULL OR missed_run_id IS NOT NULL;
COMMENT ON COLUMN pay.provider_transactions.gone_at IS 'รู้ว่าผู้ให้บริการไม่มีแถวนี้แล้วเมื่อไร (0164) · กลับมาแล้วเป็น Null';
COMMENT ON COLUMN pay.provider_transactions.missed_run_id IS 'รอบแรกที่แถวนี้หายไป ทั้งที่รอบนั้นอ่านครบ (0164) · ใช้กับชนิดที่ถามด้วยเลขไม่ได้ · เห็นอีกแล้วเป็น Null';
DROP TRIGGER provider_transactions_1_guard ON pay.provider_transactions;
CREATE TRIGGER provider_transactions_1_guard BEFORE INSERT OR UPDATE ON pay.provider_transactions FOR EACH ROW EXECUTE FUNCTION pay.guard_row('seen_run_id seen_pass gone_at missed_run_id', 'fee_charge_id send_id', '', '', '', '');

/* แถวที่ขาด: เงื่อนไขเดิมของ pay.books_lost ทุกข้อ และยังไม่รู้ว่าหายจริง */
CREATE FUNCTION pay.books_lost_rows(p_run uuid, p_pass int) RETURNS SETOF pay.provider_transactions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  WITH r AS (SELECT * FROM pay.book_runs WHERE id = p_run),
  whole AS (SELECT x.id, x.created_at FROM pay.book_runs x, r WHERE x.provider = r.provider AND x.mode = r.mode AND x.id <> r.id AND x.status = 'done' AND x.unread = 0 ORDER BY x.created_at DESC, x.id DESC LIMIT 1),
  seen AS (SELECT t.transaction_id, t.type, t.transaction_at FROM pay.provider_transactions t, r WHERE t.seen_run_id = r.id AND t.seen_pass = p_pass)
  SELECT t.* FROM pay.provider_transactions t, r WHERE t.provider = r.provider AND t.mode = r.mode AND t.gone_at IS NULL
     AND (t.seen_run_id = r.id AND t.seen_pass < p_pass OR t.seen_run_id IN (SELECT x.id FROM pay.book_runs x, whole w WHERE x.provider = r.provider AND x.mode = r.mode AND x.id <> r.id AND (x.created_at, x.id) >= (w.created_at, w.id)))
     AND t.transaction_at >= coalesce((SELECT min(s.transaction_at) FROM seen s), '-infinity') AND NOT EXISTS (SELECT 1 FROM seen s WHERE s.transaction_id = t.transaction_id AND s.type = t.type) $$;
COMMENT ON FUNCTION pay.books_lost_rows(uuid, int) IS 'แถวที่เคยเห็นในบัญชีของผู้ให้บริการแล้วรอบนี้ไม่มี และยังไม่รู้ว่าหายจริง (0164)';
CREATE OR REPLACE FUNCTION pay.books_lost(p_run uuid, p_pass int) RETURNS int LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT count(*)::int FROM pay.books_lost_rows(p_run, p_pass) $$;

/* แถวที่ขาดของรอบที่อ่านจบแล้วและได้ครบตามจำนวน ไม่เกิน 20 แถว · ไม่ครบหรือมากกว่านั้น: ไม่มีแถวไหนให้ตัดสิน */
CREATE FUNCTION pay.books_absent(p_run uuid) RETURNS SETOF pay.provider_transactions LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT t.* FROM pay.book_runs r, LATERAL pay.books_lost_rows(r.id, r.pass) t WHERE r.id = p_run AND r.status = 'matching'
     AND r.total = (SELECT count(*) FROM pay.provider_transactions x WHERE x.seen_run_id = r.id AND x.seen_pass = r.pass) AND pay.books_lost(r.id, r.pass) <= 20 $$;
COMMENT ON FUNCTION pay.books_absent(uuid) IS 'แถวที่ขาดซึ่งตัดสินได้ว่าหายจริงหรือไม่ (0164)';

/* p_gone: แถวที่ถามด้วยเลขแล้วผู้ให้บริการไม่มี · เรียกทุกรอบก่อนเทียบ → ยังขาดอีกกี่แถว */
CREATE FUNCTION pay.books_gone(p_run uuid, p_gone uuid[] DEFAULT '{}') RETURNS int LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  r pay.book_runs; v_absent uuid[];
BEGIN
  SELECT * INTO r FROM pay.book_runs WHERE id = p_run FOR UPDATE;
  IF r.status IS DISTINCT FROM 'matching' THEN RETURN NULL; END IF;
  UPDATE pay.provider_transactions SET gone_at = NULL, missed_run_id = NULL WHERE seen_run_id = r.id AND seen_pass = r.pass AND (gone_at IS NOT NULL OR missed_run_id IS NOT NULL);
  SELECT array_agg(t.id) INTO v_absent FROM pay.books_absent(r.id) t;
  IF v_absent IS NULL THEN RETURN r.unread; END IF;
  UPDATE pay.provider_transactions t SET gone_at = clock_timestamp() WHERE t.id = ANY (v_absent) AND CASE WHEN t.type IN ('PAYMENT', 'REFUND', 'VOID') THEN t.id = ANY (p_gone) ELSE t.missed_run_id <> r.id END;
  UPDATE pay.provider_transactions t SET missed_run_id = r.id WHERE t.id = ANY (v_absent) AND t.type NOT IN ('PAYMENT', 'REFUND', 'VOID') AND t.missed_run_id IS NULL;
  UPDATE pay.book_runs SET unread = pay.books_lost(r.id, r.pass) WHERE id = r.id RETURNING unread INTO r.unread;
  RETURN r.unread;
END $$;
COMMENT ON FUNCTION pay.books_gone(uuid, uuid[]) IS 'จดแถวที่หายจากผู้ให้บริการจริง และที่กลับมาแล้ว (0164)';
REVOKE ALL ON FUNCTION pay.books_lost_rows(uuid, int), pay.books_absent(uuid), pay.books_gone(uuid, uuid[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION pay.books_absent(uuid), pay.books_gone(uuid, uuid[]) TO chounngang_worker;

DO $do$
DECLARE
  f record; d text; n text;
BEGIN
  FOR f IN SELECT * FROM (VALUES
    /* เงินเข้าและการคืนที่หาย ขึ้นเป็น not_there จากของเราอยู่แล้ว · ชนิดอื่นไม่มีของเรา: ขึ้นจากแถวที่หาย ชื่อมีชนิดต่อท้าย เพราะการโต้แย้งใช้เลขเดียวกับเงินที่เข้า
       ขึ้น 30 วันแล้วเรื่องจบเอง: แถวนั้นไม่กลับมา และไม่มีอะไรให้คนทำในหน้านี้ · สถานะโต้แย้งของเงินก้อนนั้นไม่เปลี่ยน */
    (1, 'pay.match_books(uuid, uuid[])', $a$    UNION ALL SELECT 'unread', to_char$a$, $a$    UNION ALL SELECT 'not_there', t.transaction_id || ':' || t.type, t.type, abs(t.gross_amount), NULL, t.fee_charge_id, NULL FROM pay.provider_transactions t WHERE t.provider = r.provider AND t.mode = r.mode AND t.gone_at > clock_timestamp() - interval '30 days' AND t.type NOT IN ('PAYMENT', 'REFUND', 'VOID')
       AND NOT EXISTS (SELECT 1 FROM theirs x WHERE x.type = t.type AND x.transaction_id = t.transaction_id)
    UNION ALL SELECT 'unread', to_char$a$)
  ) AS x (no, name, was, now) ORDER BY no LOOP
    d := pg_get_functiondef(f.name::regprocedure); n := replace(d, f.was, f.now);
    IF (length(d) - length(replace(d, f.was, ''))) <> length(f.was) THEN RAISE EXCEPTION '% (%) is not as expected', f.name, f.no; END IF;
    EXECUTE n;
  END LOOP;
END $do$;

COMMIT;
