'use strict';
// Remote Start Diagnostics: decoders, read-only guard, ECU check and verdict.
const assert = require('assert');
const path = require('path');
const dir = path.join(__dirname, '..', 'apps', 'remote_start_diagnostics');
require(path.join(dir, 'model.test.js'));
const M = require(path.join(dir, 'model'));
const E = require(path.join(dir, 'ecu'));

// Only 0x22 on the three DIDs and 0x19 02 0C may leave the app.
assert.doesNotThrow(() => E.assertReadOnly(0x22, [0xF1, 0x50]));
assert.doesNotThrow(() => E.assertReadOnly(0x19, [0x02, 0x0C]));
for (const [sid, data] of [[0x2E, [0xE4, 0x10, 0x01]], [0x31, [0x01, 0xA5, 0xF0]], [0x10, [0x03]], [0x22, [0xD0, 0x74]], [0x19, [0x04, 0x80]], [0x2F, [0xD0, 0x74]]])
    assert.throws(() => E.assertReadOnly(sid, data), /blocked/);

const fake = (answers) => {
    const sent = [];
    const probe = async (addr, sid, data) => {
        sent.push([addr, sid].concat(data));
        const key = addr.toString(16) + ':' + sid.toString(16) + ':' + data.map((b) => b.toString(16)).join('');
        return answers[key] === undefined ? null : answers[key];
    };
    return { probe, sent };
};

(async () => {
    // G21 with IHKA_G05 menu not coded, DDE with an invalid RES FSC, BDC silent
    const f = fake({
        '12:22:f150': [0x62, 0xF1, 0x50, 0x0F, 0x30, 0x00],
        '12:22:4162': [0x62, 0x41, 0x62].concat(new Array(30).fill(0)),
        '12:19:2c': [0x59, 0x02, 0xFF, 0x34, 0x08, 0x00, 0x08, 0x48, 0x21, 0x00, 0x09],
        '78:22:f150': [0x62, 0xF1, 0x50, 0x0F, 0x28, 0x30],
        '78:22:e410': [0x62, 0xE4, 0x10, 0xFE],
        '78:19:2c': [0x7F, 0x19, 0x22],
    });
    const r = await E.check(f.probe);
    assert.strictEqual(r.BDC.error, 'no answer');
    assert.strictEqual(f.sent.filter((s) => s[0] === 0x40).length, 1, 'silent BDC is asked once');
    assert.strictEqual(r.IHKA.sgbd, 'IHKA_G05');
    assert.strictEqual(r.IHKA.menu, 'not coded');
    assert.strictEqual(r.IHKA.dtcRead, 'NRC 0x22');
    assert.strictEqual(r.DDE.history.totalTimeS, 0);
    assert.strictEqual(r.DDE.dtcCount, 2);
    assert.deepStrictEqual(r.DDE.resDtcs.map((d) => d.code), ['340800']);
    f.sent.forEach((s) => E.assertReadOnly(s[1], s.slice(2)));

    const v = M.verdict({ availability: 'RES not advertised', setup: 'Off', ecu: r, checked: true });
    assert.strictEqual(v.head, 'NOT ENABLED');
    assert.ok(v.why.some((w) => /FSC/.test(w)));
    assert.ok(v.why.some((w) => /BDC/.test(w)));

    assert.strictEqual(M.verdict({ availability: 'RES advertised', setup: 'On', ecu: null, checked: false }).head, 'ADVERTISED');
    assert.strictEqual(M.verdict({}).head, 'NOT CHECKED');
    // other IHKA variants: E410 is read but not decoded
    const g = fake({ '78:22:f150': [0x62, 0xF1, 0x50, 0x0F, 0x21, 0xB0], '78:22:e410': [0x62, 0xE4, 0x10, 0x01] });
    const r2 = await E.check(g.probe);
    assert.strictEqual(r2.IHKA.sgbd, 'IHKA_G11');
    assert.strictEqual(r2.IHKA.menu, null);
    assert.strictEqual(r2.IHKA.menuRaw, '01');
    console.log('remote_start_diagnostics: all checks passed');
})().catch((e) => { console.error(e); process.exit(1); });
