# -*- coding: utf-8 -*-
"""What the Excel data dictionary (build.py) and the SQL migrations (sql.py) share, so the two never disagree:
the footer columns, how a column is described, and every constraint, index, grant and policy of a table."""
import tables as D

APP_ROLE = 'chounngang_app'        # the API connects with a login role that is a member of this one; it is always under RLS
WORKER_ROLE = 'chounngang_worker'  # background jobs (payments, PMS, payouts); BYPASSRLS

# ------------------------------------------------------------ footer sets (standard on every table, extras where needed)
FT = {
    'remark': D.F('remark', 'text', 1000, '', True, 'หมายเหตุ (แทน remark เดิม)'),
    'archived_at': D.F('archived_at', 'timestamptz', '', '', True, 'ปิดใช้งานเมื่อ · Null = ใช้งานอยู่ (แทน recsts A/N)'),
    'created_by': D.F('created_by', 'uuid', '', 'FK', True, 'ผู้สร้าง · Null = ระบบสร้าง (แทน crtby)', ref='core.users', default='app.user_id()'),
    'created_at': D.F('created_at', 'timestamptz', '', '', False, 'วันเวลาที่สร้าง (แทน crtdte)', default='now()'),
    'updated_by': D.F('updated_by', 'uuid', '', 'FK', True, 'ผู้แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน updby)', ref='core.users'),
    'updated_at': D.F('updated_at', 'timestamptz', '', '', True, 'วันเวลาที่แก้ไขล่าสุด ตั้งค่าด้วย trigger (แทน upddte)'),
    'verified_by': D.F('verified_by', 'uuid', '', 'FK', True, 'ผู้ตรวจ/อนุมัติ (แทน vrfby)', ref='core.users'),
    'verified_at': D.F('verified_at', 'timestamptz', '', '', True, 'ตรวจ/อนุมัติเมื่อ'),
    'row_version': D.F('row_version', 'integer', '', '', False, 'เวอร์ชันของแถว +1 ทุกครั้งที่แก้ ใช้กันบันทึกทับกัน (แทน rowVer)', default='1'),
    'locked_by': D.F('locked_by', 'uuid', '', 'FK', True, 'ผู้ที่กำลังแก้ไข ตั้งเมื่อเปิดฟอร์ม ล้างเมื่อบันทึกหรือหมดเวลา (แทน lockBy)', ref='core.users'),
    'locked_at': D.F('locked_at', 'timestamptz', '', '', True, 'เริ่มล็อกเมื่อ ใช้ปลดล็อกที่ค้างอัตโนมัติ (แทน lockDte)'),
}


def full(t):
    return f"{t['schema']}.{t['name']}"


def footer_of(t):
    if t['footer'] == 'own':
        return []
    if t['footer'] == 'log':
        names = ['created_by', 'created_at']
    else:
        names = (['remark'] if 'remark' in t['opt'] else []) + ['archived_at', 'created_by', 'created_at', 'updated_by', 'updated_at']
        names += ['verified_by', 'verified_at'] if 'verify' in t['opt'] else []
        names += ['row_version']
        names += ['locked_by', 'locked_at'] if 'lock' in t['opt'] else []
    return [FT[n] for n in names]


def fields_of(t):
    return t['header'] + t['body'] + footer_of(t)


def describe(fd):
    s = fd['desc']
    if fd['money'] and 'สตางค์' not in s:
        s += ' (สตางค์)'
    if fd['values']:
        s += ' · ค่า: ' + ', '.join(fd['values'])
    if fd['gen']:
        s += f" · คำนวณอัตโนมัติ: {fd['gen']}"
    if fd['default']:
        s += ' · Default: ' + fd['default'].strip("'")
    if fd['ref']:
        s += f" → {fd['ref']}.id"
    return s


def sql_type(fd):
    t, size = fd['type'], fd['size']
    if t == 'char':
        return f'char({size})'
    if t == 'numeric' and size:
        return f'numeric({size})'
    return t


def grant_of(t):
    if t.get('grant'):
        return t['grant']
    if t['schema'] in ('catalog', 'content', 'pay'):
        return 'read'
    return 'append' if t['footer'] == 'log' else 'rw'


GRANTS = {'read': 'SELECT', 'append': 'SELECT, INSERT', 'rw': 'SELECT, INSERT, UPDATE', 'insert': 'INSERT'}


def specs(t):
    """Every constraint, index, grant, policy and trigger of a table, named as in the Motocycle migrations.
    Each: dict(type, name, text (for the sheet), note, + what sql.py needs)."""
    name, fn = t['name'], full(t)
    fields = fields_of(t)
    out = []
    add = lambda **k: out.append({'note': '', **k})
    pk = [x['name'] for x in fields if 'PK' in x['key']]
    add(type='PRIMARY KEY', name=f'{name}_pkey', text=', '.join(pk), cols=pk)
    lead = set()
    for u in t['uniques']:
        cols = [c for c in u if c != 'NULLS NOT DISTINCT']
        nnd = 'NULLS NOT DISTINCT' in u
        add(type='UNIQUE INDEX', name=f"{name}_{'_'.join(cols)}_key", text=', '.join(cols) + (' NULLS NOT DISTINCT' if nnd else ''),
            cols=cols, nnd=nnd, note='Null นับเป็นค่าเดียวกัน (Postgres 15+)' if nnd else '')
        lead.add(cols[0])
    for x in fields:
        if 'UK' in x['key']:
            add(type='UNIQUE INDEX', name=f"{name}_{x['name']}_key", text=x['name'], cols=[x['name']], nnd=False)
            lead.add(x['name'])
    for ix in t['indexes']:
        add(type='INDEX', name=f"{name}_{'_'.join(ix)}_idx", text=', '.join(ix), cols=list(ix))
        lead.add(ix[0])
    for x in fields:
        if x['ref']:
            tgt = x['ref'].split('.')[1]
            rule = 'set null' if x['name'] in FT else 'restrict'
            add(type='FOREIGN KEY', name=f"{name}_{x['name']}_{tgt}_id_fk", text=f"{x['name']} → {x['ref']}(id) ON DELETE {rule}",
                col=x['name'], ref=x['ref'], on_delete=rule)
            if x['name'] not in FT and x['name'] not in lead and 'UK' not in x['key']:
                add(type='INDEX', name=f"{name}_{x['name']}_idx", text=x['name'], cols=[x['name']], note='index ของ FK (Postgres ไม่สร้างให้เอง)')
                lead.add(x['name'])
    for x in fields:
        if x['values']:
            vals = ', '.join(f"'{v}'" for v in x['values'])
            add(type='CHECK', name=f"{name}_{x['name']}_check", text=f"{x['name']} in ({vals})", expr=f"{x['name']} in ({vals})")
        elif x['check']:
            add(type='CHECK', name=f"{name}_{x['name']}_check", text=x['check'], expr=x['check'])
        elif x['nonneg']:
            add(type='CHECK', name=f"{name}_{x['name']}_check", text=f"{x['name']} >= 0", expr=f"{x['name']} >= 0")
        if x['type'] in ('text', 'citext') and x['size'] and not x['values']:
            add(type='CHECK', name=f"{name}_{x['name']}_len_check", text=f"length({x['name']}) <= {x['size']}",
                expr=f"length({x['name']}) <= {x['size']}", note='ขนาดตามคอลัมน์ Size')
    for suffix, expr, why in t['checks']:
        add(type='CHECK', name=f'{name}_{suffix}_check', text=expr, expr=expr, note=why)

    # ---- who may do what: the app role's grant, then the row level security policies
    g = grant_of(t)
    if g != 'none':   # none: the app role reaches it in no way
        add(type='GRANT', name=f'{name}_grant', text=f'GRANT {GRANTS[g]} ON {fn} TO {APP_ROLE}', grant=GRANTS[g],
            note='ไม่มี DELETE: ใช้ archived_at แทนการลบ' + (' · ตารางเขียนเพิ่มอย่างเดียว' if g in ('append', 'insert') else ''))
    pol = lambda suffix, cmd, using, check, why: add(type='RLS POLICY', name=f'{name}_{suffix}', cmd=cmd, using=using, check=check, note=why,
                                                   text=f'{cmd} USING ({using})' if using else f'{cmd} WITH CHECK ({check})')
    if t['rls']:
        col = 'id' if fn == 'shop.shops' else 'shop_id'
        e = f'{col} = app.shop_id() and app.is_member()'
        pol('shop_member', 'ALL', e, e, 'พนักงานร้านเห็นและแก้เฉพาะข้อมูลของร้านตัวเอง')
    names = {x['name'] for x in fields}
    if t.get('self_row'):
        pol('self', 'ALL', 'id = app.user_id()', 'id = app.user_id()', 'ผู้ใช้เห็นและแก้เฉพาะข้อมูลของตัวเอง')
    if 'customer_id' in names:
        e = 'customer_id = app.user_id()'
        pol('customer_access', 'ALL', e, e, 'ลูกค้าเห็นเฉพาะข้อมูลของตัวเอง')
    if 'user_id' in names:
        e = 'user_id = app.user_id()'
        if t.get('own_read_only'):
            pol('own_rows', 'SELECT', e, None, 'ผู้ใช้เห็นว่าตัวเองเป็นพนักงานร้านไหน')
        else:
            pol('own_rows', 'ALL', e, e, 'ผู้ใช้เห็นเฉพาะข้อมูลของตัวเอง')
    if t.get('via'):
        parent, fk = t['via']
        e = f'exists (select 1 from {parent} p where p.id = {fk} and p.customer_id = app.user_id())'
        pol('customer_access', 'ALL', e, e, f'ลูกค้าเข้าถึงผ่าน {parent} ของตัวเอง')
    if t.get('public'):
        pol('public_read', 'SELECT', t['public'], None, 'ทุกคนอ่านได้ (หน้าค้นหา หน้าร้าน)')
    if t.get('insert_check'):
        pol('insert_own', 'INSERT', None, t['insert_check'], 'บันทึกได้เฉพาะสิ่งที่ตัวเองทำ')
    if t.get('insert_any'):
        pol('insert_any', 'INSERT', None, 'true', 'ทุกคนบันทึกเหตุการณ์ได้ (นับจากผู้เข้าชมทุกคน)')

    if t['footer'] == 'std':
        add(type='TRIGGER', name=f'{name}_touch', text='BEFORE UPDATE: updated_at = now(), updated_by = app.user_id(), row_version + 1',
            note='ฟังก์ชันกลาง sys.touch_row()')
    if fn == 'pay.ledger_entries':
        add(type='TRIGGER', name='ledger_entries_balanced', text='AFTER INSERT (deferred): ผลรวม amount ต่อ entry_group_id = 0',
            note='ฟังก์ชัน pay.check_balanced() ตรวจตอน commit')
    if t['note'] and fn != 'pay.ledger_entries':
        add(type='NOTE', name='', text=t['note'])
    return out


def rls_on(t):
    return any(s['type'] == 'RLS POLICY' for s in specs(t))
