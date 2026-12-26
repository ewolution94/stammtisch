// What Folio's browser-test runner needs to know about Stammtisch (folio/e2e/README.md). From development/:
//   node folio/e2e/run.mjs stammtisch      [--grep words] [--browser webkit]
// Local only, never in CI. The rules, the rooms and the bots are tested in tests/*.mjs, whole games with
// pictures in tools/qa.mjs; here is what only shows in a browser.
import assert from 'node:assert/strict';

const json = { 'content-type': 'application/json' };
const api = async (base, path, body, token) => {
  const r = await fetch(`${base}/api/rooms${path}`, { method: 'POST', headers: { ...json, ...(token ? { 'x-stammtisch-token': token } : {}) }, body: JSON.stringify(body ?? {}) });
  const answer = r.status === 204 ? null : await r.json();
  if (!r.ok) throw new Error(`${path}: ${r.status} ${answer?.error}`);
  return answer;
};

/** A table made on the server: `people` humans and `bots` bots, started if asked. */
async function table(base, { people = ['Anna'], bots = 0, start = false, settings } = {}) {
  const host = await api(base, '', { name: people[0], avatar: [1, 2, 3], game: 'maumau' });
  const seats = [host];
  const act = (action, body, seat = host) => api(base, `/${host.code}/${action}`, body, seat.token);
  for (const name of people.slice(1)) seats.push(await api(base, `/${host.code}/join`, { name, avatar: [4, 5, 6] }));
  for (let i = 0; i < bots; i++) await act('bot', { add: true });
  if (settings) await act('settings', settings);
  if (start) await act('start');
  return { code: host.code, seats, act };
}
/** Everyone's own view, kept open: a seat without a page would be played by the bot after 12 s. */
async function sit(base, tb) {
  const views = [];
  await Promise.all(
    tb.seats.map(async (seat, i) => {
      const r = await fetch(`${base}/api/rooms/${tb.code}/events?p=${encodeURIComponent(seat.player)}`);
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let text = '';
      const read = async () => {
        const { done, value } = await reader.read();
        if (done) return false;
        text += value;
        for (let end; (end = text.indexOf('\n\n')) >= 0; text = text.slice(end + 2)) {
          const data = /^event: view\ndata: (.*)$/m.exec(text.slice(0, end));
          if (data) views[i] = JSON.parse(data[1]);
        }
        return true;
      };
      while (!views[i]) await read();
      void (async () => { while (await read()); })().catch(() => {});
    }),
  );
  return views;
}
/** A move that gets any deal on, from a seat's own view; `dull` draws at Mau-Mau instead of playing. */
function step(d, dull = false) {
  if (d.game === 'maumau') {
    const c = dull ? null : d.playable[0];
    if (!c) return d.drawn ? { type: 'pass' } : { type: 'draw' };
    return { type: 'play', card: c, mau: d.hand.length === 2, ...(c.endsWith('J') && d.hand.length > 1 ? { wish: 'h' } : {}) };
  }
  if (d.game === 'doppelkopf') return d.phase === 'reserve' ? (d.choices.find((c) => c.kind === 'healthy') ?? d.choices[0]) : { type: 'play', card: d.legal[0] };
  if (d.game === 'skat') {
    if (d.phase === 'bid') return d.moves.find((m) => m.type === 'pass') && d.bid ? { type: 'pass' } : d.moves[0];
    if (d.phase === 'declare') return d.moves.find((m) => m.game === 'grand') ?? d.moves[0];
    if (d.phase === 'discard') return { type: 'discard', cards: d.hand.slice(0, 2) };
    return d.phase === 'play' ? { type: 'play', card: d.legal[0] } : d.moves[0];
  }
  return d.moves.find((m) => m.type === 'beat') ?? d.moves.find((m) => m.type === 'take' || m.type === 'pass') ?? d.moves[0];
}
/** Everyone at the table plays on over the API until `stop(the views)`. */
async function playUntil(tb, views, stop, dull = false) {
  for (const until = Date.now() + 40_000; Date.now() < until; await new Promise((r) => setTimeout(r, 15))) {
    if (views.some((v) => v.version !== views[0].version)) continue;
    if (stop(views)) return;
    const g = views[0].game;
    if (g.phase === 'scored') {
      await Promise.all(tb.seats.map((s) => tb.act('next', undefined, s).catch(() => {})));
      continue;
    }
    for (const seat of g.waiting ?? [g.deal.turn]) {
      const i = views.findIndex((v) => v.game.seat === seat);
      if (i >= 0) await tb.act('move', { move: step(views[i].game.deal, dull) }, tb.seats[i]).catch(() => {});
    }
  }
  const { game: g } = views[0];
  throw new Error(`the table for the pages did not get there: ${g.id} ${g.phase} ${g.deal?.phase} turn ${g.deal?.turn} waiting ${g.waiting} versions ${views.map((v) => v.version)} seats ${views.map((v) => v.game.seat)} counts ${g.deal?.counts} history ${g.match.history.length} stock ${g.deal?.stock}`);
}
/** A Mau-Mau card that plays without a question or a consequence, or null. */
const plain = (d) => (d.phase === 'play' && d.turn >= 0 && !d.drawn && !d.penalty ? (d.playable.find((c) => !/-(J|7|8|A)$/.test(c)) ?? null) : null);
/** What a page keeps to come back to its seat. */
const seatOf = (seat) => ({ [`stammtisch:seat:${seat.code}`]: JSON.stringify({ player: seat.player, token: seat.token, at: Date.now() }) });
/** A started Mau-Mau of three where it's Anna's (the first seat's) turn, with a card that fits. */
async function myMove(t, more = {}, ok = (d) => Boolean(plain(d))) {
  for (;;) {
    const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem'], start: true, ...more });
    const views = await sit(t.base, tb);
    await playUntil(tb, views, ([v]) => v.phase !== 'play' || (v.game.phase === 'deal' && v.game.deal.turn === v.game.seat && ok(v.game.deal)), true);
    if (views[0].phase === 'play') return { tb, views }; // else the cards never came: another table
  }
}
const kept = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);
/** A page of someone with a seat, at its table. */
async function at(t, tb, i = 0, options = {}) {
  const page = await t.page({ storage: seatOf(tb.seats[i]), ...options });
  await page.goto(`${options.base ?? t.base}/${tb.code}`);
  return page;
}
const NAME = { 'stammtisch:name': 'Anna' };
const settings = (page) => page.locator('ewo-settings-button button').first();
/** Two taps on the same spot, as a finger does by accident on a phone. */
const tapTwice = async (page, locator) => { const b = await locator.boundingBox(); await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2, { delay: 30 }); };
const HAND = '.hand .slot';
/** Plays a card from the keyboard. */
const enter = async (page, locator) => { await locator.focus(); await page.keyboard.press('Enter'); };
const middle = async (locator) => { const b = await locator.boundingBox(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; };
/** A double tap as fingers do it: the second one a moment later, wherever the button is by then. */
const twice = async (page, locator) => { const { x, y } = await middle(locator); await page.mouse.click(x, y); await page.waitForTimeout(180); await page.mouse.click(x, y); };
/** Anna's card `c` on the page: the hand's slots are in the view's order. */
const slot = (page, views, c) => page.locator(HAND).nth(views[0].game.deal.hand.indexOf(c));

export default {
  seed: { 'stammtisch:guide': '1', ...NAME },
  async setup({ base }) {
    const people = ['Anna', 'Benedikt der Gro', 'Christiane-Marie', 'Wilhelmine Weiß'];
    const game = (id) => ({ settings: { game: id, rounds: 2 }, start: true });
    const [lobby, empty, maumau, doko, skat, durak, result, end] = await Promise.all([
      table(base, { people: people.slice(0, 2), bots: 4 }),
      table(base),
      table(base, { people, ...game('maumau') }),
      table(base, { people, ...game('doppelkopf') }),
      table(base, { people: people.slice(0, 3), ...game('skat') }),
      table(base, { people, ...game('durak') }),
      table(base, { people, ...game('maumau') }),
      table(base, { people, ...game('maumau') }),
    ]);
    const all = { lobby, empty, maumau, doko, skat, durak, result, end };
    const views = Object.fromEntries(await Promise.all(Object.entries(all).map(async ([k, tb]) => [k, await sit(base, tb)])));
    const mine = ([v]) => v.game.phase === 'deal' && v.game.deal.phase === 'play' && v.game.deal.turn === v.game.seat;
    await Promise.all([
      playUntil(maumau, views.maumau, (v) => mine(v) && v[0].game.deal.hand.length > 6, true),
      playUntil(doko, views.doko, (v) => mine(v) && v[0].game.deal.trick.cards.length > 0),
      playUntil(skat, views.skat, mine),
      playUntil(durak, views.durak, (v) => v[0].game.deal.table?.length > 0),
      playUntil(result, views.result, ([v]) => v.game.phase === 'scored'),
      playUntil(end, views.end, ([v]) => v.game.phase === 'scored' && v.game.match.history.length > 1).then(() => end.act('stop')),
    ]);
    for (const [k, tb] of Object.entries(all)) if (k !== 'empty') for (const [key, v] of Object.entries(seatOf(tb.seats[0]))) this.seed[key] = v;
    return all;
  },
  align: ['.bar', 'main'],
  pages: [
    { name: 'home', path: '/', ready: '.home h1' },
    { name: 'join', path: (d) => `/${d.empty.code}`, ready: '.join h1', offline: false },
    { name: 'lobby', path: (d) => `/${d.lobby.code}`, ready: '.lobby .player', offline: false },
    { name: 'mau-mau', align: 'the table fills the screen', path: (d) => `/${d.maumau.code}`, ready: HAND, offline: false },
    { name: 'doppelkopf', align: 'the table fills the screen', path: (d) => `/${d.doko.code}`, ready: HAND, offline: false },
    { name: 'skat', align: 'the table fills the screen', path: (d) => `/${d.skat.code}`, ready: HAND, offline: false },
    { name: 'durak', align: 'the table fills the screen', path: (d) => `/${d.durak.code}`, ready: HAND, offline: false },
    { name: 'the end', path: (d) => `/${d.end.code}`, ready: '.final .standings li', offline: false },
  ],
  storage: [
    { key: 'stammtisch:avatar', value: [3, 4, 5], id: () => 'a seal' },
  ],
  sheets: [
    { name: 'settings', opener: settings },
    { name: 'how to play', opener: (page) => page.locator('.guides .btn').first() },
    { name: 'your seal', page: 'lobby', opener: (page) => page.locator('.player.me') },
    { name: 'a player’s sheet', page: 'lobby', opener: (page) => page.locator('.player').nth(1) },
    { name: 'a bot’s sheet', page: 'lobby', opener: (page) => page.locator('.player').nth(2) },
    { name: 'settings at the table', page: 'mau-mau', opener: settings },
    { name: 'the scores', page: 'mau-mau', opener: (page) => page.locator('.top .tool').first() },
  ],
  sameWords: /^(Benedikt der Gro|Mau-Mau.*|Doppelkopf|Skat|Durak|Re|Kontra)$/,
  skip: { 'blocked storage': 'a seat lives in the storage, so tables ask for a name again; own test below' },
  tests: {
    'on a wide screen the lobby stands in two columns, Start in sight': async (t) => {
      const page = await t.page({ viewport: { width: 1440, height: 900 } });
      await page.goto(`${t.base}/${t.data.lobby.code}`);
      const box = (selector) => page.locator(`.lobby ${selector}`).boundingBox();
      await page.locator('.lobby .go .btn').waitFor();
      const [seats, setup, start] = [await box('.seats'), await box('.setup'), await box('.go .btn')];
      assert.ok(setup.x >= seats.x + seats.width, 'the settings stand beside the table');
      assert.ok(start.y + start.height <= 900, `Start ends at ${start.y + start.height} px`);
      await page.setViewportSize({ width: 1099, height: 900 });
      assert.equal((await box('.setup')).x, (await box('.seats')).x, 'one column below 1100 px');
    },
    'nobody else’s stream shows a hand': async (t) => {
      const { tb } = await myMove(t);
      const page = await at(t, tb, 1);
      await page.locator('.hand').waitFor();
      const seen = await page.evaluate(async (code) => {
        const view = (q) => new Promise((done) => {
          const es = new EventSource(`/api/rooms/${code}/events${q}`);
          es.addEventListener('view', (e) => (es.close(), done(JSON.parse(e.data))));
        });
        const out = [];
        for (const { id } of (await view('')).players) out.push((await view(`?p=${encodeURIComponent(id)}`)).game.deal.hand);
        return out;
      }, tb.code);
      assert.deepEqual(seen, [null, null, null]);
    },
    'the lobby’s rows reach from edge to edge': async (t) => {
      const page = await t.page(t.PHONE);
      await page.goto(`${t.base}/${t.data.lobby.code}`);
      await page.locator('.player').nth(5).waitFor();
      const widths = await page.locator('.player').evaluateAll((els) => els.map((e) => e.offsetWidth - e.closest('.chairs').offsetWidth));
      assert.deepEqual([...new Set(widths)], [0]);
    },
    'a card by tapping it twice': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb, 0, t.PHONE);
      const c = plain(views[0].game.deal);
      const { piled } = views[0].game.deal;
      await slot(page, views, c).waitFor();
      await t.still(page);
      const tap = async () => page.touchscreen.tap(...(await slot(page, views, c).evaluate((el) => {
        const r = el.getBoundingClientRect(); // the middle of what shows of it in the fan
        const y = r.y + r.height * 0.4;
        const xs = Array.from({ length: Math.floor(r.width / 3) }, (_, i) => r.x + i * 3).filter((x) => el.contains(document.elementFromPoint(x, y)));
        return [xs[xs.length >> 1], y];
      })));
      await tap();
      await page.locator('.slot.lifted').waitFor();
      await page.waitForTimeout(350);
      await tap();
      await t.until(() => views[0].game.deal.piled > piled, 'the card gone');
    },
    'a card held up closes with a tap beside it, not with one on it': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb, 0, t.PHONE);
      await page.locator(HAND).first().waitFor();
      await t.still(page);
      const held = views[0].game.deal.hand.length;
      const b = await middle(page.locator(HAND).last());
      await page.mouse.move(b.x, b.y);
      await page.mouse.down();
      await page.locator('.stage').waitFor();
      await page.mouse.up();
      await page.waitForTimeout(400);
      assert.equal(await page.locator('.stage').count(), 1, 'the hold that opened it closed it');
      const big = await middle(page.locator('.stage .big'));
      await page.mouse.click(big.x, big.y);
      await page.waitForTimeout(300);
      assert.equal(await page.locator('.stage').count(), 1, 'a tap on the card closed it');
      await page.mouse.click(12, big.y);
      await page.locator('.stage').waitFor({ state: 'detached' });
      assert.equal(views[0].game.deal.hand.length, held, 'the tap played a card');
    },
    'Durak speaks of “Done” only while the button is there': async (t) => {
      const tb = await table(t.base, { people: ['Anna', 'Ben', 'Cem'], start: true, settings: { game: 'durak' } });
      const views = await sit(t.base, tb);
      const page = await at(t, tb, 0, t.PHONE);
      const has = (type) => views[0].game.deal?.moves?.some((m) => m.type === type);
      const seen = { early: false, done: false };
      const look = async (key, status, button) => {
        await page.locator('p.status').getByText(status).waitFor();
        assert.equal(await page.getByRole('button', { name: 'Done', exact: true }).count(), button, key);
        seen[key] = true;
      };
      for (let i = 0; i < 12 && !(seen.early && seen.done); i++) {
        await playUntil(tb, views, ([v]) => v.game.phase === 'deal' && has('attack') && views[0].game.deal.table.length > 0 && !views[0].game.deal.taking && !seen[has('pass') ? 'done' : 'early']);
        await (has('pass') ? look('done', 'or say “Done”', 1) : look('early', 'You can throw in already.', 0));
      }
      assert.deepEqual(seen, { early: true, done: true });
    },
    'dragging a card onto the pile with the mouse': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb);
      const c = plain(views[0].game.deal);
      await slot(page, views, c).waitFor();
      await t.still(page);
      const b = await slot(page, views, c).boundingBox();
      const { piled } = views[0].game.deal;
      await t.drag(page, { x: b.x + 14, y: b.y + 40 }, await middle(page.locator('.middle .pile')));
      await t.until(() => views[0].game.deal.piled > piled, 'the card on the pile');
    },
    'an Unter asks for the suit, and plays it': async (t) => {
      const { tb, views } = await myMove(t, {}, (d) => !d.penalty && !d.drawn && d.hand.length > 1 && d.playable.some((c) => c.endsWith('J')));
      const page = await at(t, tb);
      const c = views[0].game.deal.playable.find((x) => x.endsWith('J'));
      await enter(page, slot(page, views, c));
      await page.locator('.suitbtn').nth(1).click();
      await t.until(() => views[0].game.deal.pile.includes(c), 'the Unter on the pile');
      assert.ok(views[0].game.deal.wish);
    },
    'a double tap on the stock draws one card and leaves you the choice': async (t) => {
      for (const what of ['.stock', '.actions .btn']) {
        // Until a drawn card fits: only then is there a choice.
        for (let tries = 0; ; tries++) {
          assert.ok(tries < 14, `${what}: a drawn card that fits was kept every time`);
          const { tb, views } = await myMove(t, {}, (d) => !d.penalty && !d.drawn);
          const page = await at(t, tb);
          await page.locator(HAND).first().waitFor();
          const had = views[0].game.deal.hand;
          await twice(page, page.locator(what).first());
          await t.until(() => views[0].game.deal.hand.length > had.length, 'the drawn card');
          await page.waitForTimeout(300);
          const { drawn } = views[0].game.deal;
          await page.close();
          if (drawn) break;
        }
      }
    },
    'Doppelkopf: a double tap on “Re” doesn’t call “no 90” as well': async (t) => {
      const people = ['Anna', 'Ben', 'Cem', 'Dora'];
      const tb = await table(t.base, { people, settings: { game: 'doppelkopf' }, start: true });
      const views = await sit(t.base, tb);
      await playUntil(tb, views, ([v]) => v.game.deal?.phase === 'play');
      const page = await at(t, tb);
      await page.locator('.call').waitFor();
      await page.waitForTimeout(700);
      await twice(page, page.locator('.call'));
      await t.until(() => views[0].game.deal.announcements.length > 0, 'the call');
      await page.waitForTimeout(800);
      assert.equal(views[0].game.deal.announcements.length, 1);
      await page.locator('.call').click();
      await t.until(() => views[0].game.deal.announcements.length === 2, 'the next call, on purpose');
    },
    'a drag the system takes away, or a second finger, leaves no card in the air': {
      only: 'chromium',
      run: async (t) => {
        const { tb, views } = await myMove(t);
        const page = await at(t, tb, 0, t.PHONE);
        const c = plain(views[0].game.deal);
        await slot(page, views, c).waitFor();
        await t.still(page);
        const b = await slot(page, views, c).boundingBox();
        const a = { x: b.x + 14, y: b.y + 40 };
        const { piled } = views[0].game.deal;
        const touch = await t.touches(page);
        const up = async (id) => { await touch('touchStart', [{ ...a, id }]); for (let i = 1; i <= 8; i++) await touch('touchMove', [{ x: a.x, y: a.y - i * 20, id }]); await page.locator('.slot.dragging').waitFor(); };
        await up(0);
        await touch('touchCancel');
        await page.waitForTimeout(600);
        assert.equal(await page.locator('.slot.dragging, .slot.air').count(), 0);
        assert.equal(views[0].game.deal.piled, piled, 'the card was played');
        await up(0);
        const first = { x: a.x, y: a.y - 160, id: 0 };
        await touch('touchStart', [first, { x: a.x + 100, y: a.y + 20, id: 1 }]);
        await touch('touchEnd', [first]);
        await touch('touchEnd', []);
        await page.waitForTimeout(600);
        assert.equal(await page.locator('.slot.dragging').count(), 0, 'the card still hangs in the air');
      },
    },
    'the number keys: one press one card, none behind a sheet or a card held up': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb, 0, t.DESK);
      const c = plain(views[0].game.deal);
      const key = String(views[0].game.deal.hand.indexOf(c) + 1);
      const { piled } = views[0].game.deal;
      await slot(page, views, c).waitFor();
      await t.still(page);
      await settings(page).click();
      await page.locator('ewo-sheet[open]').waitFor();
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
      assert.equal(views[0].game.deal.piled, piled, 'played behind the settings');
      await page.keyboard.press('Escape');
      await page.locator('ewo-sheet[open]').waitFor({ state: 'detached' }).catch(() => {});
      await page.waitForTimeout(500);
      const b = await middle(slot(page, views, c));
      await page.mouse.move(b.x, b.y);
      await page.mouse.down();
      await page.locator('.stage').waitFor();
      await page.mouse.up();
      await page.keyboard.press(key);
      await page.waitForTimeout(300);
      assert.equal(views[0].game.deal.piled, piled, 'played behind the card held up');
      await page.locator('.stage .btn').click();
      await page.locator('.stage').waitFor({ state: 'detached' });
      // Held down through everyone's turn: one card, and no refusals after it.
      let posts = 0;
      page.on('request', (r) => r.url().endsWith('/move') && posts++);
      await page.keyboard.down(key);
      await t.until(() => views[0].game.deal.piled > piled, 'the key plays its card');
      await playUntil(tb, views, ([v]) => v.game.phase === 'deal' && v.game.deal.turn === v.game.seat, true);
      for (let i = 0; i < 10; i++) { await page.keyboard.down(key); await page.waitForTimeout(40); }
      await page.keyboard.up(key);
      await page.waitForTimeout(500);
      assert.equal(posts, 1, 'the held key played again');
    },
    'the next deal waits for everyone and comes': async (t) => {
      const { tb, views } = await myMove(t, { settings: { rounds: 2 } });
      const page = await at(t, tb);
      await page.locator(HAND).first().waitFor();
      await playUntil(tb, views, ([v]) => v.game.phase === 'scored');
      await page.locator('.veil .btn.primary').click();
      await tb.act('next', undefined, tb.seats[1]);
      await tb.act('next', undefined, tb.seats[2]);
      await page.locator('.veil').waitFor({ state: 'detached' });
      await page.locator(HAND).nth(3).waitFor();
    },
    'a slow server doesn’t cost you your seat': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      let times = 0;
      await page.route('**/join', (route) => (++times <= 2 ? route.fulfill({ status: 502, contentType: 'text/html', body: 'Bad gateway' }) : route.continue()));
      t.quiet(/502/);
      await page.goto(`${t.base}/${tb.code}`);
      await page.locator(HAND).first().waitFor({ timeout: 12_000 });
    },
    'Back while a table opens stays on the page before': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.home h1').waitFor();
      await page.route('**/join', async (route) => { await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); });
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.waitForTimeout(300);
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.waitForTimeout(2600);
      assert.equal(new URL(page.url()).pathname, '/');
      assert.ok(await page.locator('.home h1').isVisible());
    },
    'Back, Forward and a reload at a table': async (t) => {
      const { tb } = await myMove(t);
      const page = await t.page({ storage: seatOf(tb.seats[0]) });
      await page.goto(t.base);
      await page.locator('.input.code').fill(tb.code);
      await page.locator('.join .btn').click();
      await page.locator(HAND).first().waitFor();
      await page.goBack();
      await page.locator('.home h1').waitFor();
      await page.goForward();
      await page.locator(HAND).first().waitFor();
      await page.reload();
      await page.locator(HAND).first().waitFor();
    },
    'the connection drops and comes back': async (t) => {
      const { tb } = await myMove(t);
      const gate = await t.gate();
      t.quiet(/^console: Failed to load resource/); // the cut stream itself
      const page = await at(t, tb, 0, { base: gate.base });
      await page.locator(HAND).first().waitFor();
      const card = await page.locator(HAND).first().getAttribute('aria-label');
      gate.cut();
      await page.locator('ewo-connection[state=reconnecting]').waitFor({ state: 'attached', timeout: 8000 });
      gate.restore();
      await page.locator('ewo-connection[state=online]').waitFor({ state: 'attached', timeout: 20_000 });
      assert.equal(await page.locator(HAND).first().getAttribute('aria-label'), card);
    },
    'a card back in the hand after a long gap can be played': async (t) => {
      const { tb, views } = await myMove(t);
      const gate = await t.gate();
      t.quiet(/^console: Failed to load resource/);
      const page = await at(t, tb, 0, { base: gate.base });
      const c = plain(views[0].game.deal);
      await slot(page, views, c).waitFor();
      await page.waitForTimeout(400);
      const { piled } = views[0].game.deal;
      // The server says yes, but the page never sees the hand without the card.
      await page.route('**/move', (route) => route.fulfill({ status: 204 }));
      await enter(page, slot(page, views, c));
      await page.waitForTimeout(700);
      gate.cut();
      await page.locator('ewo-connection[state=reconnecting]').waitFor({ state: 'attached', timeout: 8000 });
      gate.restore();
      await page.locator('ewo-connection[state=online]').waitFor({ state: 'attached', timeout: 20_000 });
      await page.unroute('**/move');
      await t.until(async () => (await page.locator('.slot.air').count()) === 0, 'the card back in the fan', 4000);
      await enter(page, slot(page, views, c));
      await t.until(() => views[0].game.deal.piled > piled, 'the card played');
    },
    'a refused move comes back into the hand': async (t) => {
      const { tb, views } = await myMove(t);
      const page = await at(t, tb);
      const { hand, piled } = views[0].game.deal;
      const mine = slot(page, views, plain(views[0].game.deal));
      await mine.waitFor();
      t.quiet(/503/);
      let once = true;
      await page.route('**/move', (route) => (once ? ((once = false), route.fulfill({ status: 503, body: '' })) : route.continue()));
      await enter(page, mine);
      await page.locator('.toast').waitFor();
      await page.waitForTimeout(500);
      assert.equal(await page.locator(HAND).count(), hand.length);
      await enter(page, mine);
      await t.until(() => views[0].game.deal.piled > piled, 'the second try');
    },
    'a table with the storage blocked': async (t) => {
      const page = await t.page({ prefs: false });
      await page.addInitScript(() => {
        for (const name of ['localStorage', 'sessionStorage', 'indexedDB']) Object.defineProperty(window, name, { get: () => { throw new DOMException('e2e', 'SecurityError'); } });
      });
      await page.goto(t.base);
      await page.locator('input[autocomplete=nickname]').fill('Anna');
      await page.locator('.home .btn.primary').click();
      await page.locator('.lobby').waitFor();
      await page.waitForTimeout(400); // src/lib/scrolling.ts: nothing to click while the page scrolls
      await page.getByRole('button', { name: /Bot/ }).last().click();
      await page.locator('.lobby .player').nth(1).waitFor();
      await page.locator('.games .game').first().click();
      await page.locator('.go .btn.primary').click();
      await page.locator('.hand').waitFor();
    },
    'the host leaves, the table goes on': async (t) => {
      const { tb } = await myMove(t);
      const [anna, ben] = [await at(t, tb, 0, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), await at(t, tb, 1)];
      await ben.locator('.hand').waitFor();
      await anna.locator(HAND).first().waitFor();
      await settings(anna).click();
      // "Yes, end it" comes up where "End the game" was: a double tap only asks.
      await anna.waitForTimeout(600);
      await tapTwice(anna, anna.locator('ewo-sheet[open] .game .pair button').first());
      await anna.waitForTimeout(700);
      await anna.getByRole('button', { name: 'Keep playing' }).click();
      await anna.locator('ewo-sheet[open]').getByRole('button', { name: /Leave/ }).first().click();
      await anna.waitForTimeout(600);
      await anna.locator('.danger-fill').click();
      await anna.locator('.home h1').waitFor();
      assert.equal(await kept(anna, `stammtisch:seat:${tb.code}`), null);
      await settings(ben).click();
      await ben.locator('ewo-sheet[open]').getByRole('button', { name: /End/ }).first().click();
      await ben.waitForTimeout(600);
      await ben.locator('.danger-fill').click();
      await ben.locator('.final').waitFor();
    },
    'a table that is gone says so': async (t) => {
      const page = await t.page({ storage: seatOf({ code: 'BCDF', player: 'x', token: 'y' }) });
      t.quiet(/404/);
      await page.goto(`${t.base}/BCDF`);
      await page.locator('.gone .btn').click();
      await page.locator('.home h1').waitFor();
    },
  },
};
