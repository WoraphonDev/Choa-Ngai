// Run against a local Vite server with the API running (npm run api: the signed-in checks take the cities, models and
// shops from it), for example: node scripts/check-responsive-overlays.mjs http://localhost:5192
import assert from 'node:assert/strict';
import { launch } from './customer-guide/cdp.mjs';

const origin = process.argv[2] || 'http://localhost:5192';
const match = process.argv[3];
const browser = await launch({ port: 9447, dpr: 1, mobile: false });
const failures = [];
const navigate = async (route, width, height) => {
  await browser.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width <= 760 });
  await browser.goto('about:blank', 35);
  await browser.goto(origin + route, 700);
};
const check = async (name, fn) => {
  if (match && !name.includes(match)) return;
  try { await fn(); console.log('PASS', name); }
  catch (error) { failures.push(name); console.error('FAIL', name, error.message); }
};
const bounds = (selector) => browser.eval(`
  const e = [...document.querySelectorAll(${JSON.stringify(selector)})].at(-1);
  if (!e) return null;
  const r = e.getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: innerWidth, height: innerHeight };
`);
const fits = async (selector) => {
  const r = await bounds(selector);
  assert.ok(r && r.left >= -1 && r.right <= r.width + 1 && r.top >= -1 && r.bottom <= r.height + 1, JSON.stringify(r));
};
const contained = (selector, parent) => browser.eval(`
  const elements = [...document.querySelectorAll(${JSON.stringify(selector)})];
  if (!elements.length) throw new Error('Missing layout target');
  return elements.every(e => {
    const a = e.getBoundingClientRect(), b = e.closest(${JSON.stringify(parent)}).getBoundingClientRect();
    return a.width > 0 && a.left >= b.left - 1 && a.right <= b.right + 1 && e.scrollWidth <= e.clientWidth + 1;
  });
`);
const pageFits = () => browser.eval('return document.documentElement.scrollWidth <= innerWidth + 1;');
const keyboard = async (key = 'Tab') => {
  const code = key === 'Escape' ? 27 : 9;
  for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: code });
};
const focusAtEdge = async (selector, edge) => {
  await keyboard();
  const result = await browser.eval(`
    const control = [...document.querySelectorAll(${JSON.stringify(selector)})].find(e => e.getClientRects().length);
    if (!control) throw new Error('Missing focus target');
    control.blur();
    const rect = control.getBoundingClientRect();
    const point = ${edge === 'top' ? '31' : 'innerHeight - 35'};
    window.scrollBy({top: rect.top + rect.height / 2 - point, behavior: 'instant'});
    control.focus({preventScroll:true});
    await new Promise(r => setTimeout(r, 160));
    const b = control.getBoundingClientRect(), at = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return {focused: document.activeElement === control, visible: control.contains(at), blocker: at?.className?.toString()};
  `);
  assert.ok(result.focused && result.visible, JSON.stringify(result));
};
const demo = '/?data=local&lang=en#/';
try {
  await check('landscape bottom menu and its currency picker', async () => {
    await navigate(demo + 'home', 667, 375);
    await browser.click('.gk-lq__tab[aria-haspopup="menu"]');
    await fits('.gk-pop--menu');
    await browser.click('.gk-menu__item', 'Currency');
    await fits('.cn-pickwrap');
  });
  for (const [name, anchor, panel] of [
    ['account', '.cn-tme', '.cn-acct'],
    ['notifications', '.gk-top__bell', '.gk-pop'],
  ]) {
    await check(`landscape ${name} popup`, async () => {
      await navigate(demo + 'home', 667, 375);
      await browser.click(anchor);
      await fits(panel);
    });
  }
  await check('footer currency picker and its last option', async () => {
    await navigate(demo + 'home', 320, 568);
    await browser.click('footer [data-pick=cur]');
    await fits('.cn-pickwrap');
    await browser.eval(`document.querySelector('.cn-pickwrap [data-setcur]:last-child').scrollIntoView({block:'nearest'});`);
    await fits('.cn-pickwrap [data-setcur]:last-child');
  });
  await check('landscape pickup time and nested dropdown', async () => {
    await navigate(demo + 'search', 667, 375);
    await browser.click('[data-f=time]');
    await fits('.gk-pop');
    await browser.click('.cn-pop--time .gk-dd');
    await fits('.gk-pop--dd');
    await browser.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await browser.sleep(350);
    await fits('.cn-pop--time [data-ok]');
  });
  for (const [width, height] of [[1440, 520], [768, 560], [667, 375]]) {
    await check(`search palette footer at ${width}×${height}`, async () => {
      await navigate(demo + 'home', width, height);
      await browser.click('.gk-top .gk-search');
      await fits('.gk-palette__foot');
    });
  }
  for (const width of [320, 768, 1440]) {
    await check(`calendar months fit at ${width}px`, async () => {
      await navigate(demo + 'home', width, 780);
      await browser.click('[data-f=dates]');
      await fits('.gk-pop');
      assert.ok(await browser.eval(`
        const tracks = [...document.querySelectorAll('.gk-pop .gk-rp__months')];
        return tracks.length && tracks.every(e => e.scrollWidth <= e.clientWidth + 1);
      `), 'calendar days are horizontally clipped');
    });
  }
  for (const [route, trigger, panel] of [
    ['home', '[data-f=city]', '.gk-pop'],
    ['activities', '[data-f=day]', '.gk-pop'],
    ['search/nimman-wheels', '[data-share]', '.gk-pop--share'],
  ]) {
    await check(`short viewport popup on ${route}`, async () => {
      await navigate(demo + route, 667, 375);
      await browser.click(trigger);
      await fits(panel);
    });
  }

  for (const width of [320, 390]) {
    await check(`map controls fit at ${width}px`, async () => {
      await navigate(demo + 'search', width, 700);
      await browser.click('[data-map-toggle]');
      await fits('#cn-mv-count');
      await fits('#cn-mv [data-filters]');
      assert.ok(await contained('.cn-mv__tools', '.cn-mv'));
      assert.ok(await browser.eval(`return document.querySelector('#app').inert && document.querySelector('.cn-lqwrap').inert;`));
      await keyboard('Escape');
      assert.ok(await browser.eval(`return !document.querySelector('#app').inert && document.activeElement.matches('[data-map-toggle]');`));
    });
  }
  for (const [route, selector, edge, width, height] of [
    [demo + 'search?city=cnx', '.cn-list .gk-btn', 'bottom', 320, 568],
    [demo + 'search/nimman-wheels', '#cn-table .gk-qty__add', 'top', 667, 375],
    [demo + 'search/nimman-wheels', '#cn-table .gk-cr__vp', 'bottom', 667, 375],
    [demo + 'trips/5310.448.027', '[data-act=message]', 'top', 1440, 760],
    ['/partner/?data=local&lang=en#/policy', '[data-save]', 'bottom', 667, 375],
    ['/partner/?data=local&lang=en#/reviews', '.cn-prev__form button[type=submit]', 'top', 820, 640],
  ]) {
    await check(`keyboard reveals ${route.split('#/')[1]} at the ${edge} on ${width}px`, async () => {
      await navigate(route, width, height);
      await focusAtEdge(selector, edge);
    });
  }
  await check('booking warning does not cover the floating booking action at 820px', async () => {
    await navigate(demo + 'search/nimman-wheels', 820, 650);
    await browser.click('.gk-bkbar__go');
    const message = await bounds('.gk-toast'), bar = await bounds('.gk-bkbar');
    assert.ok(message && bar && message.bottom <= bar.top, JSON.stringify({message, bar}));
  });
  for (const width of [667, 820, 1440]) {
    await check(`form warning does not cover drawer actions at ${width}px`, async () => {
      await navigate('/partner/?data=local&lang=en#/tours/list', width, 650);
      await browser.click('[data-add]');
      await browser.click('.gk-drawer [data-save]');
      const message = await bounds('.gk-toast'), foot = await bounds('.gk-drawer__foot');
      assert.ok(message && foot && message.bottom <= foot.top, JSON.stringify({message, foot}));
    });
  }
  for (const route of ['home', 'saved', 'search/nimman-wheels']) {
    await check(`prices fit in shop cards on ${route}`, async () => {
      await navigate(demo + route, 820, 800);
      assert.ok(await contained('.cn-top__price', '.cn-top'));
    });
  }
  await check('toolbar account and More stay visible at 768px', async () => {
    await navigate(demo + 'saved', 768, 810);
    await fits('.cn-tme');
    assert.ok(await contained('.cn-tnav__more', '.cn-tnav'));
  });
  for (const [width, height] of [[320, 568], [667, 375], [768, 560], [1440, 780]]) {
    await check(`message composer is visible at ${width}×${height}`, async () => {
      await navigate(demo + 'messages/kata-surf-bikes', width, height);
      await fits('.gk-chat__send');
      const send = await bounds('.gk-chat__send'), navigation = await bounds('.cn-lqwrap');
      if (width <= 760) assert.ok(send.bottom < navigation.top - 8, JSON.stringify({ send, navigation }));
    });
  }
  await check('partner chat composer fits in landscape', async () => {
    await navigate('/partner/?data=local&lang=en#/inbox?t=g-anna', 667, 375);
    await fits('.gk-chat__send');
    assert.ok((await bounds('.gk-chat__send')).bottom < (await bounds('.gk-tabbar')).top);
  });
  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.pathname === '/partner/') localStorage.setItem('choungang:pinned', '1');` });
  for (const width of [320, 901, 1024, 1280]) {
    await check(`fleet table fits with the sidebar expanded at ${width}px`, async () => {
      await navigate('/partner/?data=local&lang=en#/fleet', width, 800);
      assert.ok(await contained('.cn-fleet__see', '.cn-fleet'));
      assert.ok(await contained('.cn-fleet [data-units]', '.cn-fleet'));
    });
  }
  await check('rental dates and duration remain visible at 320px', async () => {
    await navigate(demo + 'home', 320, 710);
    assert.ok(await contained('.cn-sbox [data-out=dates]', '.cn-sbox'));
    await navigate(demo + 'search/nimman-wheels', 320, 710);
    await browser.click('.gk-qty__add');   // on a phone the booking bar comes with the first picked bike
    await browser.sleep(900);
    assert.ok(await contained('.gk-bkbar__dates > span', '.gk-bkbar__in'));
  });
  for (const [width, height] of [[320, 568], [390, 844], [659, 710], [667, 375], [760, 780]]) {
    await check(`one bar at the foot of the shop page at ${width}×${height}: the menu, then the booking bar`, async () => {
      await navigate('/?data=local&lang=th#/search/nimman-wheels', width, height);
      // wait for the page, then start with nothing picked: the site brings back the bikes the round before went on to book
      await browser.eval(`
        const wait = () => new Promise((r) => setTimeout(r, 100));
        for (let i = 0; i < 80 && !document.querySelector('.gk-bkbar'); i++) await wait();
        for (let i = 0, less; i < 20 && (less = document.querySelector('.cn-bk__plan.is-on .gk-qty__less')); i++) { less.click(); await wait(); }
      `);
      await browser.sleep(400);
      const bars = () => browser.eval(`
        const top = (s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r?.height ? r.top : null; };
        const button = document.querySelector('#cn-bookbar .gk-bkbar__go'), r = button.getBoundingClientRect();
        const x = r.left + r.width / 2, y = r.top + r.height / 2;
        return { menu: top('.cn-lqwrap'), booking: top('.gk-bkbar'), summary: getComputedStyle(document.querySelector('#cn-reserve')).position, x, y,
          clickable: r.height > 0 && button.contains(document.elementFromPoint(x, y)) };
      `);
      const before = await bars();
      assert.ok(before.menu !== null && before.booking === null && before.summary === 'static', JSON.stringify(before));
      await browser.click('.gk-qty__add');
      await browser.sleep(900);
      const after = await bars();
      assert.ok(after.menu === null && after.booking !== null && after.clickable, JSON.stringify(after));
      await browser.click('.gk-qty__less');
      await browser.sleep(700);
      const emptied = await bars();
      assert.ok(emptied.menu !== null && emptied.booking === null, JSON.stringify(emptied));
      await browser.click('.gk-qty__add');
      await browser.sleep(900);
      const { x, y } = await bars();
      for (const type of ['mousePressed', 'mouseReleased']) {
        await browser.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      }
      await browser.sleep(700);
      assert.match(await browser.eval('return location.hash;'), /\/book$/);
    });
  }
  for (const [width, height] of [[390, 844], [667, 375], [820, 1180]]) {
    await check(`a booking button can be pressed all the way past the summary at ${width}×${height}`, async () => {
      await navigate('/?data=local&lang=th#/search/nimman-wheels', width, height);
      const stuck = await browser.eval(`
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        for (let i = 0; i < 80 && !document.querySelector('.gk-bkbar'); i++) await wait(100);
        if (!document.querySelector('.cn-bk__plan.is-on')) document.querySelector('#cn-table .gk-qty__add').click();
        await wait(600);
        const card = document.querySelector('#cn-reserve');
        const pressable = (b) => { const r = b.getBoundingClientRect(); return r.height > 0 && [.15, .85].every((k) => b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height * k))); };
        const stuck = [];
        for (let top = innerHeight + 20; top > -card.offsetHeight - 20; top -= 20) {
          window.scrollBy({ top: card.getBoundingClientRect().top - top, behavior: 'instant' });
          await wait(50);
          if (!pressable(document.querySelector('.gk-bkbar__go')) && !pressable(card.querySelector('[data-reserve]'))) stuck.push(top);
        }
        return stuck;
      `);
      assert.deepEqual(stuck, []);
    });
  }
  await check('review reply suggestions show all their text', async () => {
    await navigate('/partner/?data=local&lang=en#/reviews', 320, 710);
    assert.ok(await browser.eval(`
      const choices = [...document.querySelectorAll('.cn-prev__form .cn-quick__b')];
      return choices.length > 0 && choices.every(e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1);
    `));
  });
  await check('checkout recommendations and rider summary fit at 320px', async () => {
    await navigate(demo + 'search/nimman-wheels', 320, 780);
    await browser.click('.gk-qty__add');
    await browser.click('#cn-bookbar .gk-bkbar__go');
    assert.ok(await contained('.cn-rec__txt', '.cn-rec'));
    assert.ok(await browser.eval(`return [...document.querySelectorAll('.cn-rec__txt')].every(e => e.clientWidth >= 170);`));
    await browser.eval(`
      const values = { first:'Layout', last:'Test', email:'international.rental.reservations@example.com', phone:'0812345678' };
      for (const [name, value] of Object.entries(values)) {
        const input = document.querySelector('[name=' + name + ']');
        input.value = value;
        input.dispatchEvent(new Event('input', {bubbles:true}));
        input.dispatchEvent(new Event('change', {bubbles:true}));
      }
    `);
    await browser.click('.cn-book__next button[type=submit]');
    assert.ok(await contained('.cn-book__rider dd', '.cn-book__rider'));
  });

  await browser.send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const fetchPage = fetch.bind(window);
    window.fetch = (input, options) => {
      const url = new URL(typeof input === 'string' ? input : input.url, location.href);
      if (url.origin !== location.origin || !url.pathname.startsWith('/api/')) return fetchPage(input, options);
      const email = 'international.motorcycle.rental.reservations.layout@example.com';
      const profile = { displayName: 'Layout test', email, phone: '+66800000003' };
      const signedIn = !location.search.includes('guest=1');
      const longName = 'InternationalMotorcycleRentalReservationsLayoutTestStation';
      const replies = {
        '/api/health': {ok:true}, '/api/me': signedIn ? {user:profile,shops:[]} : {}, '/api/me/profile': {profile},
        '/api/auth/get-session': {user:{twoFactorEnabled:true}}, '/api/auth/list-sessions': [],
        '/api/auth/passkey/list-user-passkeys': [{id:'layout',name:longName,createdAt:'2026-12-13T10:00:00Z'}], '/api/auth/list-accounts': [],
        '/api/sign-in-methods': {email:true,twoFactor:true}, '/api/auth/email-otp/send-verification-otp': {success:true}, '/api/auth/sign-in/email-otp': {twoFactorRedirect:true},
        '/api/admin/me': {role:'admin'},
        '/api/admin/bookings': {bookings:[{refNo:'100.200.300',shop:longName,status:'confirmed',pmsStatus:'conflict',overbookingEscalatedAt:'2026-12-13T10:00:00Z',email,phone:'+66800000003',guest:longName,totalAmount:300,rentalDays:3}],total:1},
        '/api/admin/staff': {staff:[{userId:'test-person',displayName:'Layout Test',email,role:'admin',createdAt:'2026-12-13T10:00:00Z',passkeys:1}],history:[],me:'test-person'},
      };
      /* what is not made up here (the cities, models, shops and settings every page loads at start) comes from the API
         when one runs (npm run api), else an empty answer: without them the pages stopped at start (QA L52) */
      if (url.pathname in replies) return Promise.resolve(Response.json(replies[url.pathname]));
      return fetchPage(input, options).then((r) => (r.ok ? r : Response.json({})), () => Response.json({}));
    };
  ` });
  await check('security badge dot and label stay on one row', async () => {
    await navigate('/?lang=en#/account/security', 659, 710);
    const badges = await browser.eval(`
      return [...document.querySelectorAll('.cn-acc__row > .gk-tag')].map(e => {
        const dot = e.querySelector('i').getBoundingClientRect();
        const text = document.createRange();
        text.selectNode(e.lastChild);
        const label = text.getBoundingClientRect();
        return dot.right < label.left && Math.abs((dot.top + dot.bottom - label.top - label.bottom) / 2) <= 4;
      });
    `);
    assert.deepEqual(badges, [true, true, true]);
  });
  await check('long passkey names stay inside the card', async () => {
    await navigate('/?lang=en#/account/security', 320, 710);
    assert.ok(await pageFits());
    assert.ok(await contained('[data-del-key]', '.cn-acc'));
  });
  await check('account tabs and long read-only email stay visible', async () => {
    await navigate('/?lang=en#/account/profile', 320, 710);
    assert.ok(await contained('.page--account .gk-tabs > a', '.gk-tabs'));
    assert.ok(await contained('.cn-acc__value', '.cn-acc'));
    assert.match(await browser.eval(`return document.querySelector('.cn-acc__value').textContent;`), /@example\.com/);
  });
  await check('email-code and backup-code forms fit with a long email', async () => {
    await navigate('/?guest=1&lang=en#/signin', 320, 710);
    await browser.eval(`document.querySelector('[name=email]').value = 'international.motorcycle.rental.reservations.layout@example.com';`);
    await browser.click('[data-step=email] [type=submit]');
    assert.ok(await pageFits());
    assert.ok(await contained('[data-sent] b', '.cn-signpage__form'));
    await browser.eval(`document.querySelector('[name=code]').value = '123456';`);
    await browser.click('[data-step=code] [type=submit]');
    await browser.click('[data-swap]');
    assert.ok(await pageFits());
    assert.ok(await contained('[data-two-sub] b', '.cn-signpage__form'));
  });
  await check('back-office booking card fits with long names and both status tags', async () => {
    await navigate('/admin/#/bookings', 320, 720);
    assert.ok(await pageFits());
    assert.ok(await contained('.cn-adm__booking-tags .gk-tag', '.cn-adm__item'));
    assert.ok(await contained('.cn-adm__stats > span', '.cn-adm__item'));
  });
  await check('keyboard reveals a back-office booking above the bottom menu', async () => {
    await navigate('/admin/#/bookings', 320, 720);
    await focusAtEdge('a.cn-adm__item', 'bottom');
  });
  await check('back-office staff details show the entire email address', async () => {
    await navigate('/admin/#/staff', 320, 720);
    await browser.click('.cn-staff__acts button', 'รายละเอียดและประวัติ');
    assert.ok(await contained('.gk-modal__head p', '.gk-modal'));
  });
} finally {
  await browser.close();
}
assert.deepEqual(failures, []);
