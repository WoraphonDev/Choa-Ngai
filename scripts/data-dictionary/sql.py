# -*- coding: utf-8 -*-
"""Write the PostgreSQL 18 migrations from the same definitions as the data dictionary.
   python3 -B scripts/data-dictionary/sql.py scripts/data-dictionary db/migrations"""
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, sys.argv[1])
import tables as D  # noqa: E402
from common import APP_ROLE, WORKER_ROLE, describe, fields_of, full, rls_on, specs, sql_type  # noqa: E402

OUT = sys.argv[2]
SCHEMAS = ['catalog', 'content', 'core', 'shop', 'booking', 'pay', 'msg', 'pms', 'ads', 'search', 'sys']
q = lambda n: f'"{n}"'
qt = lambda t: f'"{t["schema"]}"."{t["name"]}"'
qref = lambda r: '.'.join(q(p) for p in r.split('.'))
lit = lambda s: "'" + s.replace("'", "''") + "'"
BASE = [t for t in D.T if not t['since']]   # tables of 0000/0001; a table with since= comes in its own later migration

GENERATED = '-- สร้างจาก scripts/data-dictionary (tables.py) ชุดเดียวกับ docs/data-dictionary.xlsx: แก้ที่ tables.py แล้วสร้างใหม่ อย่าแก้ไฟล์นี้ตรงๆ\n'


def column(fd):
    parts = [q(fd['name']), sql_type(fd)]
    if fd['gen']:
        parts.append(f"GENERATED ALWAYS AS ({fd['gen']}) STORED")
    elif fd['default'] == 'GENERATED ALWAYS AS IDENTITY':
        parts.append('GENERATED ALWAYS AS IDENTITY')
    elif fd['default']:
        parts.append(f"DEFAULT {fd['default']}")
    if not fd['null']:
        parts.append('NOT NULL')
    return ' '.join(parts)


def as_created(t):
    """The table as its own migration made it: columns added later (F since=…) and their indexes come in those migrations."""
    later = {f['name'] for f in t['body'] if f.get('since')}
    if not later:
        return t
    return {**t, 'body': [f for f in t['body'] if not f.get('since')], 'indexes': [i for i in t['indexes'] if not later & set(i)],
            'uniques': [u for u in t['uniques'] if not later & set(u)], 'checks': [c for c in t['checks'] if c[0] not in later]}


def tables_sql(ts):
    """CREATE TABLE, foreign keys, indexes, triggers and comments of these tables (0000, or a later migration)."""
    ts = [as_created(t) for t in ts]
    o = []
    fks, idx, trg, com = [], [], [], []
    for t in ts:
        sp = specs(t)
        cols = [column(fd) for fd in fields_of(t)]
        cons = []
        for s in sp:
            if s['type'] == 'PRIMARY KEY':
                cons.append(f"CONSTRAINT {q(s['name'])} PRIMARY KEY ({', '.join(q(c) for c in s['cols'])})")
            elif s['type'] == 'CHECK':
                cons.append(f"CONSTRAINT {q(s['name'])} CHECK ({s['expr']})")
            elif s['type'] == 'FOREIGN KEY':
                fks.append(f"ALTER TABLE {qt(t)} ADD CONSTRAINT {q(s['name'])} FOREIGN KEY ({q(s['col'])}) REFERENCES {qref(s['ref'])}({q('id')}) ON DELETE {s['on_delete']};")
            elif s['type'] in ('INDEX', 'UNIQUE INDEX'):
                uniq = 'UNIQUE ' if s['type'] == 'UNIQUE INDEX' else ''
                nnd = ' NULLS NOT DISTINCT' if s.get('nnd') else ''
                idx.append(f"CREATE {uniq}INDEX {q(s['name'])} ON {qt(t)} USING btree ({', '.join(q(c) for c in s['cols'])}){nnd};")
            elif s['type'] == 'TRIGGER' and s['name'].endswith('_touch'):
                trg.append(f"CREATE TRIGGER {q(s['name'])} BEFORE UPDATE ON {qt(t)} FOR EACH ROW EXECUTE FUNCTION sys.touch_row();")
            elif s['type'] == 'TRIGGER' and s['name'] == 'ledger_entries_balanced':
                trg.append(f"CREATE CONSTRAINT TRIGGER {q(s['name'])} AFTER INSERT ON {qt(t)} DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION pay.check_balanced();")
        o.append(f'-- {full(t)}: {t["desc"]}')
        if t['note']:
            o.append(f'-- {t["note"]}')
        o.append(f'CREATE TABLE {qt(t)} (\n\t' + ',\n\t'.join(cols + cons) + '\n);')
        o.append('')
        com.append(f"COMMENT ON TABLE {qt(t)} IS {lit(t['desc'])};")
        com += [f"COMMENT ON COLUMN {qt(t)}.{q(fd['name'])} IS {lit(describe(fd))};" for fd in fields_of(t)]
    o += ['-- ---------- foreign keys (หลังสร้างครบทุกตาราง ไม่ต้องเรียงลำดับ) · ไม่ลบจริง จึงเป็น restrict ยกเว้นคอลัมน์ผู้แก้ไข ----------'] + fks + ['']
    o += ['-- ---------- indexes ----------'] + idx + ['']
    o += ['-- ---------- triggers ----------'] + trg + ['']
    o += ['-- ---------- คำอธิบาย (ชุดเดียวกับ Data Dictionary ดูได้ด้วย \\d+ ใน psql) ----------'] + com
    return o


def init_sql():
    o = [GENERATED,
         '-- 0000 โครงสร้าง: extension, schema, ฟังก์ชันกลาง, ตารางทั้งหมด, foreign key, index, trigger, คำอธิบายตารางและคอลัมน์',
         '-- ต้องใช้ PostgreSQL 18 ขึ้นไป (uuidv7() ในตัว) และ PostGIS',
         '',
         'CREATE EXTENSION IF NOT EXISTS postgis;',
         'CREATE EXTENSION IF NOT EXISTS citext;',
         '']
    o += [f'CREATE SCHEMA IF NOT EXISTS {q(s)};' for s in ['app'] + SCHEMAS]
    o += ['',
          '-- ---------- ผู้ใช้และร้านของคำขอนี้: API ตั้งต่อ transaction ด้วย set_config(\'app.user_id\', ..., true) ----------',
          "CREATE FUNCTION app.user_id() RETURNS uuid LANGUAGE sql STABLE AS",
          "$$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;",
          "CREATE FUNCTION app.shop_id() RETURNS uuid LANGUAGE sql STABLE AS",
          "$$ SELECT nullif(current_setting('app.shop_id', true), '')::uuid $$;",
          '',
          '-- ---------- footer: updated_at, updated_by และ row_version ตั้งที่นี่ที่เดียว ----------',
          '-- กันบันทึกทับกัน: แอปส่ง UPDATE ... WHERE id = $1 AND row_version = $2 ถ้าได้ 0 แถว แปลว่ามีคนแก้ไปก่อนแล้ว',
          'CREATE FUNCTION sys.touch_row() RETURNS trigger LANGUAGE plpgsql AS $$',
          'BEGIN',
          '  NEW.updated_at := now();',
          '  NEW.updated_by := coalesce(app.user_id(), NEW.updated_by);',
          '  NEW.row_version := OLD.row_version + 1;',
          '  RETURN NEW;',
          'END $$;',
          '',
          '-- ---------- บัญชีคู่: ผลรวมของแต่ละกลุ่มรายการต้องเป็น 0 ตรวจตอน commit ----------',
          'CREATE FUNCTION pay.check_balanced() RETURNS trigger LANGUAGE plpgsql AS $$',
          'BEGIN',
          '  IF (SELECT sum(amount) FROM pay.ledger_entries WHERE entry_group_id = NEW.entry_group_id) <> 0 THEN',
          "    RAISE EXCEPTION 'ledger entry group % does not balance', NEW.entry_group_id;",
          '  END IF;',
          '  RETURN NULL;',
          'END $$;',
          '']
    o += tables_sql(BASE)
    return '\n'.join(o) + '\n'


def access_sql(ts):
    """The app role's grant on each of these tables, and their row level security policies."""
    o = []
    pols = []
    for t in ts:
        sp = specs(t)
        g = next(s for s in sp if s['type'] == 'GRANT')
        o.append(f"GRANT {g['grant']} ON {qt(t)} TO {APP_ROLE};")
        if rls_on(t):
            pols.append(f'-- {full(t)}')
            pols.append(f'ALTER TABLE {qt(t)} ENABLE ROW LEVEL SECURITY;')
            for s in sp:
                if s['type'] != 'RLS POLICY':
                    continue
                line = f"CREATE POLICY {q(s['name'])} ON {qt(t)} FOR {s['cmd']} TO {APP_ROLE}"
                if s['using']:
                    line += f"\n  USING ({s['using']})"
                if s['check']:
                    line += f"\n  WITH CHECK ({s['check']})"
                pols.append(line + ';')
    return o, pols


def security_sql():
    roles = f'{APP_ROLE}, {WORKER_ROLE}'
    o = [GENERATED,
         '-- 0001 ความปลอดภัยชั้นฐานข้อมูล (แบบเดียวกับ Motocycle)',
         f'-- 1) API ต่อด้วย login role ที่เป็นสมาชิกของ {APP_ROLE} ซึ่งอยู่ใต้ RLS เสมอ และไม่ใช่เจ้าของตาราง',
         f'--    เช่น CREATE ROLE chounngang_api LOGIN PASSWORD \'...\' IN ROLE {APP_ROLE};  (สร้างนอก migration)',
         f'-- 2) งานเบื้องหลัง (รับเงิน PMS จ่ายเงินร้าน) ใช้ {WORKER_ROLE} ซึ่งข้าม RLS ได้ · การสร้าง role ที่ BYPASSRLS ต้องใช้ superuser',
         "-- 3) ข้อมูลร้านกั้นด้วย app.shop_id() + การเป็นพนักงานร้าน (shop.shop_members) · ข้อมูลลูกค้ากั้นด้วย app.user_id()",
         '-- 4) ไม่มีใครได้สิทธิ์ DELETE: ปิดใช้งานด้วย archived_at · ตารางประวัติและล็อกได้แค่ SELECT, INSERT',
         '',
         'DO $$ BEGIN',
         f"  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '{APP_ROLE}') THEN",
         f'    CREATE ROLE {APP_ROLE} NOLOGIN;',
         '  END IF;',
         f"  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = '{WORKER_ROLE}') THEN",
         f'    CREATE ROLE {WORKER_ROLE} NOLOGIN BYPASSRLS;',
         '  END IF;',
         'END $$;',
         '',
         '-- public เก็บ PostGIS และ citext: ทุก role ใช้ฟังก์ชันและชนิดข้อมูลในนั้นได้ แต่สร้างของใหม่ไม่ได้',
         'REVOKE CREATE ON SCHEMA public FROM PUBLIC;',
         f"GRANT USAGE ON SCHEMA {', '.join(q(s) for s in ['public', 'app'] + SCHEMAS)} TO {roles};",
         '',
         '-- ---------- พนักงานร้าน: definer เพื่อไม่ให้ policy ของ shop_members วนเรียกตัวเอง ----------',
         'CREATE FUNCTION app.shop_role() RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS',
         '$$ SELECT m.role FROM shop.shop_members m',
         '   WHERE m.shop_id = app.shop_id() AND m.user_id = app.user_id() AND m.archived_at IS NULL $$;',
         'CREATE FUNCTION app.is_member() RETURNS boolean LANGUAGE sql STABLE AS',
         '$$ SELECT app.shop_role() IS NOT NULL $$;',
         'REVOKE ALL ON ALL FUNCTIONS IN SCHEMA app FROM PUBLIC;',
         f'GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA app TO {roles};',
         '',
         f'-- ---------- สิทธิ์ของ {APP_ROLE} ทีละตาราง (คอลัมน์ GRANT ในแผ่น Constraints & Indexes) ----------']
    grants, pols = access_sql(BASE)
    o += grants
    o += ['', f'-- ---------- {WORKER_ROLE}: ข้าม RLS แต่ก็ไม่ได้สิทธิ์ DELETE ----------']
    o += [f"GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA {', '.join(q(s) for s in SCHEMAS)} TO {WORKER_ROLE};"]
    o += [f"GRANT USAGE ON ALL SEQUENCES IN SCHEMA {', '.join(q(s) for s in SCHEMAS)} TO {roles};", '']
    o += ['-- ---------- Row Level Security ----------'] + pols
    return '\n'.join(o) + '\n'


def later_sql(since):
    """A later migration: the tables tables.py marks since=<file>, written the same way as 0000/0001, then the
    hand-written rest (other roles' grants, first rows) from scripts/data-dictionary/after/<file>.sql."""
    ts = [t for t in D.T if t['since'] == since]
    grants, pols = access_sql(ts)
    o = [GENERATED, f'-- {since[:4]} ' + ', '.join(full(t) for t in ts) + ' (ตาราง สิทธิ์ และ RLS สร้างจาก tables.py · ส่วนท้ายจาก after/' + since + '.sql)', '']
    o += tables_sql(ts)
    o += ['', f'-- ---------- สิทธิ์ของ {APP_ROLE} และ {WORKER_ROLE} (ตารางใหม่ไม่ได้สิทธิ์จาก GRANT ... ON ALL TABLES ใน 0001) ----------'] + grants
    o += [f'GRANT SELECT, INSERT, UPDATE ON {qt(t)} TO {WORKER_ROLE};' for t in ts]
    o += [f'GRANT USAGE ON ALL SEQUENCES IN SCHEMA {", ".join(sorted({q(t["schema"]) for t in ts}))} TO {APP_ROLE}, {WORKER_ROLE};']
    if pols:
        o += ['', '-- ---------- Row Level Security ----------'] + pols
    extra = os.path.join(sys.argv[1], 'after', since + '.sql')
    if os.path.exists(extra):
        o += ['', open(extra, encoding='utf-8').read().rstrip()]
    return '\n'.join(o) + '\n'


os.makedirs(OUT, exist_ok=True)
files = [('0000_init.sql', init_sql()), ('0001_security.sql', security_sql())]
files += [(f'{since}.sql', later_sql(since)) for since in sorted({t['since'] for t in D.T if t['since'] and not t['manual']})]   # manual: written by hand
for name, body in files:
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as fh:
        fh.write(body)
    print('wrote', os.path.join(OUT, name), body.count('\n'), 'lines')
