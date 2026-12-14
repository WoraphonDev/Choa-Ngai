import html
W, GAP, HD, RH, PADX = 250, 70, 34, 26, 20
def T(id_, name, col, rows, ref=False, y=None):
    return dict(id=id_, name=name, col=col, rows=rows, ref=ref, y=y)
def R(name, typ='', key='', to=''):
    return (name, typ, key, to)
G = {}
G['er_shop'] = ('ร้าน ทีม และการสมัคร', [
  T('users','core.users',0,[R('id','uuid','PK')],True),
  T('apps','shop.applications',0,[R('id','uuid','PK'),R('user_id','uuid','FK'),R('shop_name','text'),R('city_id','uuid','FK','catalog.cities'),R('status','text'),R('verified_at','timestamptz'),R('shop_id','uuid','FK')]),
  T('docs','shop.application_documents',0,[R('id','uuid','PK'),R('application_id','uuid','FK'),R('kind','text'),R('storage_key','text'),R('purged_at','timestamptz')]),
  T('cities','catalog.cities',1,[R('id','uuid','PK')],True),
  T('shops','shop.shops',1,[R('id','uuid','PK'),R('slug','text','UK'),R('city_id','uuid','FK'),R('status','text'),R('commission_rate','numeric'),R('deposit_per_bike','bigint'),R('cancel_notice_hours','smallint'),R('listed_at','timestamptz'),R('open_requested_at','timestamptz'),R('verified_by','uuid','FK','core.users')]),
  T('mem','shop.shop_members',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('user_id','uuid','FK','core.users'),R('role','text')]),
  T('inv','shop.shop_invites',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('email','citext'),R('role','text'),R('expires_at','timestamptz'),R('accepted_at','timestamptz')]),
  T('chg','shop.change_requests',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('changes','jsonb'),R('status','text')]),
  T('pho','shop.shop_photos',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('media_id','uuid','FK','content.media'),R('sort_order','smallint')]),
 ], [('users','id','apps','user_id'),('apps','id','docs','application_id'),('shops','id','apps','shop_id'),('cities','id','shops','city_id'),
     ('shops','id','mem','shop_id'),('shops','id','inv','shop_id'),('shops','id','chg','shop_id'),('shops','id','pho','shop_id')])
G['er_booking'] = ('รถ ราคา และการจอง', [
  T('models','catalog.bike_models',0,[R('id','uuid','PK')],True),
  T('fleet','shop.fleet_lines',0,[R('id','uuid','PK'),R('shop_id','uuid','FK','shop.shops'),R('bike_model_id','uuid','FK'),R('units','integer'),R('base_price_per_day','bigint'),R('is_on_sale','boolean'),R('source','text')]),
  T('invd','shop.inventory_days',0,[R('id','uuid','PK'),R('fleet_line_id','uuid','FK'),R('day','date'),R('units_total','integer'),R('units_sold','integer'),R('units_blocked','integer'),R('price_per_day','bigint'),R('stop_sell','boolean'),R('min_rental_days','smallint')]),
  T('rates','shop.rate_plans',0,[R('id','uuid','PK'),R('shop_id','uuid','FK','shop.shops'),R('code','text'),R('payment_timing','text'),R('free_cancel_hours','smallint'),R('late_cancel_fee_days','smallint')]),
  T('addons','shop.addons',0,[R('id','uuid','PK'),R('shop_id','uuid','FK','shop.shops'),R('code','text'),R('price','bigint'),R('charge_per','text')]),
  T('items','booking.booking_items',1,[R('id','uuid','PK'),R('booking_id','uuid','FK'),R('fleet_line_id','uuid','FK'),R('rate_plan_id','uuid','FK'),R('quantity','smallint'),R('price_per_day','bigint'),R('line_amount','bigint')]),
  T('badd','booking.booking_addons',1,[R('id','uuid','PK'),R('booking_id','uuid','FK'),R('addon_id','uuid','FK'),R('quantity','smallint'),R('line_amount','bigint')]),
  T('ev','booking.booking_events',1,[R('id','uuid','PK'),R('booking_id','uuid','FK'),R('kind','text'),R('actor_type','text'),R('amount_change','bigint')]),
  T('rev','booking.reviews',1,[R('id','uuid','PK'),R('booking_id','uuid','FK'),R('score','numeric'),R('status','text'),R('shop_reply','text')]),
  T('bk','booking.bookings',2,[R('id','uuid','PK'),R('shop_id','uuid','FK','shop.shops'),R('customer_id','uuid','FK','core.users'),R('ref_no','text','UK'),R('pin_hash','text'),R('status','text'),R('pick_at','timestamptz'),R('return_at','timestamptz'),R('total_amount','bigint'),R('commission_amount','bigint'),R('free_cancel_until','timestamptz'),R('cancelled_by','text'),R('cancel_fee','bigint'),R('pms_status','text'),R('overbooking_deadline','timestamptz'),R('moved_to_booking_id','uuid','FK'),R('package_id','uuid','FK','tour.packages')]),
 ], [('models','id','fleet','bike_model_id'),('fleet','id','invd','fleet_line_id'),('fleet','id','items','fleet_line_id'),('rates','id','items','rate_plan_id'),('addons','id','badd','addon_id'),
     ('bk','id','items','booking_id'),('bk','id','badd','booking_id'),('bk','id','ev','booking_id'),('bk','id','rev','booking_id'),('bk','id','bk','moved_to_booking_id')])
G['er_pms'] = ('การเชื่อมต่อ PMS', [
  T('shops','shop.shops',0,[R('id','uuid','PK')],True),
  T('fleet','shop.fleet_lines',0,[R('id','uuid','PK')],True,y=300),
  T('conn','pms.connections',1,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('kind','text'),R('base_url','text'),R('api_key_ref','text'),R('api_key_hint','text'),R('webhook_secret_ref','text'),R('price_source','text'),R('status','text'),R('last_sync_at','timestamptz')]),
  T('units','pms.units',1,[R('id','uuid','PK'),R('connection_id','uuid','FK'),R('external_id','text'),R('name','text'),R('mapping_mode','text'),R('fleet_line_id','uuid','FK'),R('status','text')]),
  T('blk','pms.unit_blocks',2,[R('id','uuid','PK'),R('unit_id','uuid','FK'),R('day','date'),R('source','text')]),
  T('res','pms.reservations',2,[R('id','uuid','PK'),R('unit_id','uuid','FK'),R('booking_item_id','uuid','FK','booking.booking_items'),R('external_id','text'),R('status','text'),R('attempts','smallint'),R('sent_at','timestamptz')]),
  T('inb','pms.inbound_events',2,[R('id','uuid','PK'),R('connection_id','uuid','FK'),R('external_event_id','text'),R('event_type','text'),R('processed_at','timestamptz'),R('error','text')]),
  T('log','pms.sync_logs',2,[R('id','bigint','PK'),R('connection_id','uuid','FK'),R('level','text'),R('message','text')]),
 ], [('shops','id','conn','shop_id'),('fleet','id','units','fleet_line_id'),('conn','id','units','connection_id'),('units','id','blk','unit_id'),('units','id','res','unit_id'),('conn','id','inb','connection_id'),('conn','id','log','connection_id')])
G['er_talk'] = ('ข้อความ คำถาม โปรโมต และคู่มือ', [
  T('th','msg.threads',0,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('customer_id','uuid','FK','core.users'),R('booking_id','uuid','FK','booking.bookings'),R('last_message_at','timestamptz'),R('shop_unread_count','integer'),R('status','text')]),
  T('msg','msg.messages',0,[R('id','uuid','PK'),R('thread_id','uuid','FK'),R('sender_type','text'),R('sender_user_id','uuid','FK','core.users'),R('body','text')]),
  T('qr','msg.quick_replies',0,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('title','text'),R('is_auto_reply','boolean'),R('keywords','text[]')]),
  T('shops','shop.shops',1,[R('id','uuid','PK')],True,y=250),
  T('q','shop.questions',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('customer_id','uuid','FK','core.users'),R('status','text'),R('answer','text'),R('answered_at','timestamptz')]),
  T('promo','ads.shop_promotions',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('preferred_enabled','boolean'),R('ads_enabled','boolean'),R('bid_per_click','bigint'),R('daily_budget','bigint')]),
  T('ad','ads.ad_events',2,[R('id','bigint','PK'),R('shop_id','uuid','FK'),R('kind','text'),R('placement','text'),R('cost','bigint')]),
  T('tip','content.area_tips',2,[R('id','uuid','PK'),R('shop_id','uuid','FK'),R('city_id','uuid','FK','catalog.cities'),R('section_code','text'),R('source_url','text'),R('status','text'),R('verified_at','timestamptz')]),
 ], [('shops','id','th','shop_id'),('th','id','msg','thread_id'),('shops','id','qr','shop_id'),('shops','id','q','shop_id'),('shops','id','promo','shop_id'),('shops','id','ad','shop_id'),('shops','id','tip','shop_id')])
G['er_tour'] = ('ทริปและแพ็กเกจ', [
  T('trips','tour.trips',0,[R('id','uuid','PK'),R('shop_id','uuid','FK','shop.shops'),R('city_id','uuid','FK','catalog.cities'),R('slug','text'),R('category','text'),R('adult_price','bigint'),R('child_price','bigint'),R('seats','smallint'),R('status','text'),R('verified_at','timestamptz')]),
  T('pkg','tour.packages',0,[R('id','uuid','PK'),R('trip_id','uuid','FK'),R('bike_model_id','uuid','FK','catalog.bike_models'),R('min_days','smallint'),R('discount_type','text'),R('discount_value','integer'),R('status','text')]),
  T('dep','tour.departures',1,[R('id','uuid','PK'),R('trip_id','uuid','FK'),R('start_time','time'),R('end_time','time'),R('weekdays','smallint[]'),R('seats','smallint')]),
  T('tb','tour.bookings',1,[R('id','uuid','PK'),R('ref_no','text'),R('trip_id','uuid','FK'),R('departure_id','uuid','FK'),R('bike_booking_id','uuid','FK'),R('day','date'),R('units','smallint'),R('total_amount','bigint'),R('status','text'),R('attended_at','timestamptz')]),
  T('dd','tour.departure_days',2,[R('departure_id','uuid','PK FK'),R('day','date','PK'),R('seats_sold','integer'),R('closed_at','timestamptz'),R('close_reason','text')]),
  T('bk','booking.bookings',2,[R('id','uuid','PK'),R('package_id','uuid','FK','tour.packages')],True,y=260),
 ], [('trips','id','pkg','trip_id'),('trips','id','dep','trip_id'),('trips','id','tb','trip_id'),('dep','id','tb','departure_id'),('dep','id','dd','departure_id'),('bk','id','tb','bike_booking_id')])
G['er_sys'] = ('ระบบกลาง', [
  T('users','core.users',0,[R('id','uuid','PK')],True,y=170),
  T('aud','sys.audit_log',1,[R('id','bigint','PK'),R('shop_id','uuid','FK','shop.shops'),R('actor_user_id','uuid','FK'),R('action','text'),R('entity_type','text'),R('entity_id','uuid'),R('risk','text'),R('before','jsonb'),R('after','jsonb'),R('reason','text'),R('ip','inet'),R('user_agent','text')]),
  T('noti','core.notifications',1,[R('id','bigint','PK'),R('user_id','uuid','FK'),R('shop_id','uuid','FK','shop.shops'),R('kind','text'),R('title','text'),R('link','text'),R('read_at','timestamptz')]),
  T('staff','core.platform_staff',1,[R('user_id','uuid','PK FK'),R('role','text'),R('note','text')]),
  T('out','sys.outbox',2,[R('id','bigint','PK'),R('event_type','text'),R('aggregate_type','text'),R('aggregate_id','uuid'),R('attempts','smallint'),R('next_attempt_at','timestamptz'),R('published_at','timestamptz')]),
  T('set','sys.settings',2,[R('id','uuid','PK'),R('key','text','UK'),R('group_code','text'),R('value_type','text'),R('value','text'),R('default_value','text')]),
 ], [('users','id','aud','actor_user_id'),('users','id','noti','user_id'),('users','id','staff','user_id')])

e = lambda s: html.escape(str(s), quote=True)
def render(key):
    title, tabs, links = G[key]
    cols = sorted({t['col'] for t in tabs})
    colx = {c: PADX + 20 + i * (W + GAP) for i, c in enumerate(cols)}
    ys = {c: 16 for c in cols}
    pos = {}
    for t in tabs:
        c = t['col']; y = t['y'] if t['y'] is not None else ys[c]
        h = HD + RH * len(t['rows'])
        pos[t['id']] = (colx[c], y, h, t)
        ys[c] = y + h + 26
    width = colx[cols[-1]] + W + PADX + 20
    height = max(p[1] + p[2] for p in pos.values()) + 16
    def rowy(tid, col):
        x, y, h, t = pos[tid]
        i = [r[0] for r in t['rows']].index(col)
        return y + HD + i * RH + RH / 2
    out = []
    stroke = 'stroke="var(--mute)" stroke-width="1" fill="none"'
    loops = {}
    for a, ac, b, bc in links:
        ax, ay0, _, _ = pos[a]; bx, by0, _, _ = pos[b]
        y1, y2 = rowy(a, ac), rowy(b, bc)
        if ax == bx:
            last = ax == colx[cols[-1]] and ax != colx[cols[0]]
            o = 1 if last else -1
            n = loops[(ax, o)] = loops.get((ax, o), 0) + 1
            ex = ax + W if o == 1 else ax
            lx = ex + o * (14 + 8 * (n - 1))
            out.append(f'<path d="M{ex} {y1} H{lx} V{y2} H{ex}" {stroke}/>')
            e1, o1, e2, o2 = ex, o, ex, o
        else:
            if ax < bx: e1, o1, e2, o2 = ax + W, 1, bx, -1
            else: e1, o1, e2, o2 = ax, -1, bx + W, 1
            m = (e1 + e2) / 2
            out.append(f'<path d="M{e1} {y1} C{m} {y1},{m} {y2},{e2} {y2}" {stroke}/>')
        out.append(f'<path d="M{e1+8*o1} {y1-6} V{y1+6} M{e1+12*o1} {y1-6} V{y1+6}" {stroke}/>')
        out.append(f'<path d="M{e2+13*o2} {y2} L{e2} {y2-6} M{e2+13*o2} {y2} L{e2} {y2} M{e2+13*o2} {y2} L{e2} {y2+6}" {stroke}/>')
    for x, y, h, t in pos.values():
        sch, nm = t['name'].split('.')
        dash = ' stroke-dasharray="4 3"' if t['ref'] else ''
        hb = 'var(--card)' if t['ref'] else 'var(--or-bg)'
        hc = 'var(--mute)' if t['ref'] else 'var(--or)'
        out.append(f'<g class="ert"><rect x="{x}" y="{y}" width="{W}" height="{h}" rx="10" fill="var(--bg)" stroke="var(--line)" stroke-width="1"{dash}/>')
        out.append(f'<path d="M{x} {y+10} Q{x} {y} {x+10} {y} H{x+W-10} Q{x+W} {y} {x+W} {y+10} V{y+HD} H{x} Z" fill="{hb}"/>')
        out.append(f'<line x1="{x}" y1="{y+HD}" x2="{x+W}" y2="{y+HD}" stroke="var(--line)"/>')
        out.append(f'<text x="{x+12}" y="{y+HD/2}" dominant-baseline="central" class="erh"><tspan fill="var(--mute)" font-weight="500">{e(sch)}.</tspan><tspan fill="{hc}" font-weight="700">{e(nm)}</tspan></text>')
        for i, (n, ty, k, to) in enumerate(t['rows']):
            ry = y + HD + i * RH + RH / 2
            if i: out.append(f'<line x1="{x+10}" y1="{y+HD+i*RH}" x2="{x+W-10}" y2="{y+HD+i*RH}" stroke="var(--line)" stroke-opacity=".6"/>')
            out.append(f'<text x="{x+12}" y="{ry}" dominant-baseline="central" class="ern" fill="var(--ink)">{e(n)}</text>')
            right = x + W - 10
            if k:
                bw = 14 + 6.6 * len(k)
                col = 'var(--blue)' if k == 'FK' else ('var(--or)' if 'PK' in k else 'var(--mute)')
                out.append(f'<rect x="{right-bw}" y="{ry-9}" width="{bw}" height="18" rx="5" fill="none" stroke="{col}" stroke-opacity=".55"/>')
                out.append(f'<text x="{right-bw/2}" y="{ry}" text-anchor="middle" dominant-baseline="central" class="erk" fill="{col}">{e(k)}</text>')
                right -= bw + 6
            label, lc = (('→ ' + to), 'var(--blue)') if to else (ty, 'var(--mute)')
            if label and 12 + 7.4 * len(n) + 10 + 6.2 * len(label) <= right - x:
                out.append(f'<text x="{right}" y="{ry}" text-anchor="end" dominant-baseline="central" class="ert2" fill="{lc}">{e(label)}</text>')
        out.append('</g>')
    svg = (f'<svg class="erd-svg" width="{width}" height="{height}" viewBox="0 0 {width} {height}" role="img" aria-label="ER diagram {e(title)}">'
           + ''.join(out) + '</svg>')
    return title, svg
