// Auto-Refresh (js/layout.js) und Service Worker (sw.js) mit gestubbtem Browser.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { isCompletePage, nextReload } = require('../../js/layout-core.js');

const ROOT = path.join(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const PAGE = '<html><script src="js/layout.js?v=1"></script></html>';

test('isCompletePage: nur vollständige Plan-Seiten', () => {
    assert.ok(isCompletePage(PAGE));
    assert.ok(!isCompletePage(''));
    assert.ok(!isCompletePage(PAGE.replace('</html>', '')));
    assert.ok(!isCompletePage('<html>502 Bad Gateway</html>'));
});

test('nextReload: jeder 5. ist hart, Müll zählt als 0', () => {
    let stored = null;
    const hard = [];
    for (let i = 0; i < 10; i++) {
        const n = nextReload(stored);
        stored = String(n.count);
        hard.push(n.hard);
    }
    assert.deepStrictEqual(hard.map(Number), [0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
    assert.deepStrictEqual(nextReload('abc'), { count: 1, hard: false });
});

// Lädt die Seite einmal "frisch"; storage überlebt wie im Browser den Reload.
function loadPage(storage, server, withCore = true) {
    const calls = [];
    const timers = [];
    const ctx = {
        console, Date, Intl, setTimeout() {}, clearTimeout() {},
        setInterval: (fn, ms) => timers.push({ fn, ms }),
        navigator: {},
        location: {
            pathname: '/', search: '',
            reload: () => calls.push('soft'),
            replace: (u) => calls.push(u),
        },
        sessionStorage: {
            getItem: (k) => (k in storage ? storage[k] : null),
            setItem: (k, v) => { storage[k] = v; },
        },
        document: {
            readyState: 'loading', documentElement: {},
            getElementById: () => null, querySelector: () => null,
            querySelectorAll: () => [], addEventListener() {},
        },
        addEventListener() {},
        matchMedia: () => ({ matches: false, addEventListener() {} }),
        XMLHttpRequest: class {
            open() {}
            send() {
                if (server.down) return;  // Netzfehler/Timeout: onload kommt nie
                this.status = server.status;
                this.responseText = server.body;
                this.onload();
            }
        },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    if (withCore) vm.runInContext(read('js/layout-core.js'), ctx);
    vm.runInContext(read('js/layout.js'), ctx);
    return { calls, ctx, minute: () => timers.filter((t) => t.ms === 60000).forEach((t) => t.fn()) };
}

test('Refresh: Ausfall/Fehlerseite/leere Seite → kein Reload, danach wieder', () => {
    const server = { down: true };
    const p = loadPage({}, server);
    p.minute();
    Object.assign(server, { down: false, status: 502, body: PAGE });
    p.minute();
    Object.assign(server, { status: 200, body: '' });
    p.minute();
    assert.deepStrictEqual(p.calls, []);
    server.body = PAGE;
    p.minute();
    assert.deepStrictEqual(p.calls, ['soft']);
});

test('Refresh: Zähler überlebt Reloads, 5. ist hart', () => {
    const storage = {};
    const all = [];
    for (let i = 0; i < 5; i++) {
        const p = loadPage(storage, { status: 200, body: PAGE });
        p.minute();
        all.push(...p.calls);
    }
    assert.deepStrictEqual(all.slice(0, 4), ['soft', 'soft', 'soft', 'soft']);
    assert.match(all[4], /^\/\?cb=\d+$/);
});

test('Refresh: ohne layout-core bleibt der Notfall-Reload zuständig', () => {
    assert.strictEqual(loadPage({}, {}, false).ctx.REFRESH_READY, undefined);
    assert.strictEqual(loadPage({}, {}).ctx.REFRESH_READY, true);
});

// ── Service Worker ──
function loadSW() {
    const store = new Map();
    const handlers = {};
    const net = {};
    const abs = (k) => new URL(k, 'https://x.at/').href;
    const ctx = {
        URL, Response, Promise,
        fetch: () => (net.down ? Promise.reject(new Error('offline'))
                               : Promise.resolve(new Response(net.body, { status: net.status || 200 }))),
        caches: {
            open: async () => ({ put: async (k, r) => { store.set(abs(k), r); } }),
            match: async (k) => { const r = store.get(abs(k)); return r && r.clone(); },
        },
        self: {
            location: { origin: 'https://x.at' },
            addEventListener: (n, f) => { handlers[n] = f; },
        },
    };
    vm.runInNewContext(read('sw.js'), ctx);
    const get = async (url, mode = 'cors') => {
        let out;
        handlers.fetch({ request: { method: 'GET', url: abs(url), mode }, respondWith: (p) => { out = p; } });
        const r = await out;
        await new Promise((res) => setImmediate(res));
        return r;
    };
    return { store, net, get };
}

test('SW: ein Eintrag pro Datei, Fehlerseiten nie im Cache, offline der letzte Stand', async () => {
    const sw = loadSW();
    sw.net.body = 'alt';
    await sw.get('css/style.css?v=1');
    sw.net.body = 'neu';
    assert.strictEqual(await (await sw.get('css/style.css?v=2')).text(), 'neu');
    assert.strictEqual(sw.store.size, 1);

    sw.net.body = 'plan';
    await sw.get('./?cb=1', 'navigate');
    Object.assign(sw.net, { status: 502, body: 'kaputt' });
    assert.strictEqual((await sw.get('./', 'navigate')).status, 502);
    sw.net.down = true;
    assert.strictEqual(await (await sw.get('./?cb=9', 'navigate')).text(), 'plan');
    assert.strictEqual((await sw.get('data/trains.json?cb=2')).type, 'error');
});
