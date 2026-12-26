# -*- coding: utf-8 -*-
"""Write the class diagram page (domain model) from the same table definitions as the data dictionary.
   python3 -B scripts/data-dictionary/classes.py scripts/data-dictionary docs/class-diagram.html
   Attributes and associations come from tables.py; operations are the business rules the API and the database
   carry out (server/routes, server/lib, db/migrations), written by hand below."""
import json
import os
import sys

sys.dont_write_bytecode = True
HERE = sys.argv[1]
sys.path.insert(0, HERE)
import tables as D  # noqa: E402
from common import FT, footer_of, full  # noqa: E402

# table → class name, and its status: api (on the API) · demo (only in the web demo) · plan (not built)
CLASSES = {
    'catalog.cities': ('City', 'api'), 'catalog.bike_types': ('BikeType', 'api'), 'catalog.bike_models': ('BikeModel', 'api'),
    'catalog.facilities': ('Facility', 'api'), 'content.media': ('Media', 'api'),
    'shop.shops': ('Shop', 'api'), 'shop.shop_members': ('ShopMember', 'api'), 'shop.fleet_lines': ('FleetLine', 'api'),
    'shop.inventory_days': ('InventoryDay', 'api'), 'shop.rate_plans': ('RatePlan', 'api'), 'shop.long_stay_discounts': ('LongStayDiscount', 'api'),
    'shop.addons': ('Addon', 'api'), 'ads.shop_promotions': ('ShopPromotion', 'api'),
    'booking.bookings': ('Booking', 'api'), 'booking.booking_items': ('BookingItem', 'api'), 'booking.booking_addons': ('BookingAddon', 'api'),
    'booking.booking_guests': ('BookingGuest', 'api'), 'booking.booking_events': ('BookingEvent', 'api'),
    'booking.reviews': ('Review', 'api'), 'booking.review_scores': ('ReviewScore', 'api'),
    'core.users': ('User', 'api'), 'msg.threads': ('Thread', 'api'), 'msg.messages': ('Message', 'api'),
    'pms.connections': ('PmsConnection', 'demo'), 'pms.units': ('PmsUnit', 'demo'), 'pms.reservations': ('PmsReservation', 'demo'),
    'pay.payments': ('Payment', 'plan'), 'pay.refunds': ('Refund', 'plan'), 'pay.payouts': ('Payout', 'plan'), 'pay.ledger_entries': ('LedgerEntry', 'plan'),
}
# shop_id on these is only the tenant column (for RLS): the real owner is another parent, so no Shop association is drawn
TENANT_ONLY = {'BookingItem', 'BookingAddon', 'BookingGuest', 'BookingEvent', 'InventoryDay', 'Review', 'ReviewScore', 'Message',
               'PmsUnit', 'PmsReservation', 'Payment', 'Refund', 'LedgerEntry'}
# whole–part pairs: the part has no life of its own (UML composition, a filled diamond at the whole)
COMPOSE = {('Booking', 'BookingItem'), ('Booking', 'BookingAddon'), ('Booking', 'BookingGuest'), ('Booking', 'BookingEvent'),
           ('Review', 'ReviewScore'), ('Thread', 'Message'), ('FleetLine', 'InventoryDay'), ('Shop', 'FleetLine'), ('Shop', 'RatePlan'),
           ('Shop', 'LongStayDiscount'), ('Shop', 'Addon'), ('PmsConnection', 'PmsUnit')}
AT_LEAST_ONE = {('Booking', 'BookingItem')}
ENUM_OF = {('Booking', 'status'): 'BookingStatus', ('Booking', 'pms_status'): 'PmsStatus', ('Booking', 'payment_mode'): 'PaymentMode',
           ('BookingGuest', 'licence_type'): 'LicenceType', ('RatePlan', 'payment_timing'): 'PaymentTiming'}
OPS = {
    'Shop': ['search(city, period, sort): Shop[] «static»', 'isMember(user): Boolean'],
    'FleetLine': ['offers(days): Offer[]', 'left(days): Int'],
    'InventoryDay': ['take(qty) «all days or none»', 'release(qty)'],
    'RatePlan': ['quote(line, dayPrices, deals): Quote', 'isRefundable(): Boolean'],
    'LongStayDiscount': ['appliesTo(days): Boolean'],
    'Booking': ['place(input): Booking «static»', 'changeDates(period)', 'cancel(reason): Money', 'pickUp()', 'returnBike()', 'noShow()', 'cancelFeeNow(): Money'],
    'Review': ['score(): Decimal «avg of aspects»'],
    'Thread': ['post(sender, body): Message', 'markRead(side)'],
    'User': ['myBookings(tab): Booking[]', 'save(shop) / unsave(shop)'],
    'ShopPromotion': ['sponsoredShops(city): Shop[] «static»'],
    'PmsConnection': ['sync()', 'pullEvents(cursor)'],
    'PmsReservation': ['deliver(booking)', 'cancel()'],
    'Payment': ['charge()'], 'Refund': ['approve()', 'send()'], 'Payout': ['closeWeek(shop, monday) «static»'],
    'LedgerEntry': ['post(group) «sum = 0»'],
    'AuthUser': ['signInWithEmailCode()', 'signInWithPasskey()', 'signInWithLine() / Google()'],
}
TYPES = {'uuid': 'UUID', 'text': 'String', 'citext': 'Email', 'char': 'Code', 'integer': 'Int', 'smallint': 'Int', 'boolean': 'Boolean',
         'timestamptz': 'DateTime', 'date': 'Date', 'time': 'Time', 'numeric': 'Decimal', 'jsonb': 'Json', 'text[]': 'String[]', 'uuid[]': 'String[]',
         'geography(Point,4326)': 'Point', 'inet': 'IP'}


def uml_type(t, f):
    if (CLASSES[full(t)][0], f['name']) in ENUM_OF:
        return ENUM_OF[(CLASSES[full(t)][0], f['name'])]
    if f['type'] == 'bigint' and f['money']:
        return 'Money'
    if f['type'] == 'bigint':
        return 'Long'
    if f['values']:
        return 'Enum'
    return TYPES.get(f['type'], f['type'])


classes, assocs = [], []
for t in D.LIVE:
    fn = full(t)
    if fn not in CLASSES:
        continue
    name, status = CLASSES[fn]
    foot = {f['name'] for f in footer_of(t)}
    attrs = []
    for f in t['header'] + t['body']:
        if 'PK' in f['key'] or f['ref']:
            continue
        attrs.append({'n': f['name'], 't': uml_type(t, f), 'opt': f['null'], 'vals': f['values'] or [], 'd': f['desc']})
    classes.append({'id': name, 'table': fn, 'pkg': t['schema'], 'status': status, 'desc': t['desc'], 'attrs': attrs, 'ops': OPS.get(name, []),
                    'footer': [f['name'] for f in footer_of(t) if f['name'] in foot]})
    for f in t['header'] + t['body']:
        if not f['ref'] or f['name'] in FT or f['ref'] not in CLASSES:
            continue
        parent = CLASSES[f['ref']][0]
        if f['name'] == 'shop_id' and name in TENANT_ONLY:
            continue
        child_many = '0..1' if 'UK' in f['key'] else ('1..*' if (parent, name) in AT_LEAST_ONE else '*')
        assocs.append({'from': parent, 'to': name, 'mp': '0..1' if f['null'] else '1', 'mc': child_many, 'via': f['name'],
                       'kind': 'comp' if (parent, name) in COMPOSE else 'assoc'})

# sign-in lives in Better Auth's own tables (db/migrations/0004_better_auth.sql), not in tables.py
AUTH = [
    ('AuthUser', 'บัญชีล็อกอิน (auth."user") id เดียวกับ core.users', [('email', 'Email', False), ('emailVerified', 'Boolean', False), ('name', 'String', False)]),
    ('Session', 'session ที่ยังไม่หมดอายุ (auth.session)', [('token', 'String', False), ('expiresAt', 'DateTime', False), ('ipAddress', 'String', True)]),
    ('Account', 'ช่องทางล็อกอินที่ผูกไว้ (auth.account)', [('providerId', 'String', False), ('accountId', 'String', False)]),
    ('Passkey', 'passkey ของอุปกรณ์ (auth.passkey)', [('name', 'String', True), ('publicKey', 'String', False), ('deviceType', 'String', False)]),
]
for name, desc, attrs in AUTH:
    classes.append({'id': name, 'table': 'auth.' + {'AuthUser': '"user"', 'Session': 'session', 'Account': 'account', 'Passkey': 'passkey'}[name],
                    'pkg': 'auth', 'status': 'api', 'desc': desc, 'attrs': [{'n': n, 't': ty, 'opt': o, 'vals': [], 'd': ''} for n, ty, o in attrs],
                    'ops': OPS.get(name, []), 'footer': []})
assocs += [{'from': 'User', 'to': 'AuthUser', 'mp': '1', 'mc': '1', 'via': 'id', 'kind': 'assoc'},
           {'from': 'AuthUser', 'to': 'Session', 'mp': '1', 'mc': '*', 'via': 'userId', 'kind': 'comp'},
           {'from': 'AuthUser', 'to': 'Account', 'mp': '1', 'mc': '*', 'via': 'userId', 'kind': 'comp'},
           {'from': 'AuthUser', 'to': 'Passkey', 'mp': '1', 'mc': '*', 'via': 'userId', 'kind': 'comp'}]

enums = []
for (cls, col), ename in ENUM_OF.items():
    tbl = next(t for t in D.LIVE if CLASSES.get(full(t), ('',))[0] == cls)
    f = next(f for f in tbl['header'] + tbl['body'] if f['name'] == col)
    if not any(e['id'] == ename for e in enums):
        enums.append({'id': ename, 'vals': f['values'], 'used': f'{cls}.{col}'})

data = {'classes': classes, 'assocs': assocs, 'enums': enums}
with open(os.path.join(HERE, 'class-template.html'), encoding='utf-8') as fh:
    page = fh.read()
page = page.replace('/*DATA*/null', json.dumps(data, ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/'))
with open(sys.argv[2], 'w', encoding='utf-8') as fh:
    fh.write(page)
print('wrote', sys.argv[2], len(classes), 'classes', len(assocs), 'associations', len(enums), 'enums')
