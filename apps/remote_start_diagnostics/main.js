'use strict';
const { t } = require('./kit/i18n');
const fs = require('fs');
const path = require('path');
const mgu = require('./kit/mgu');
const { Diag } = require('./kit/diag');
const M = require('./model');
const E = require('./ecu');

const VERSION = '0.2.2';
const groups = [
    { iface: 'de.bmw.infotainment.climate.climatemaster.ClimateMaster', fields: {
        statusAvailableParkingFunctionsRES: ['RES availability', M.availability, true],
        parkingFunctionsRES: ['ClimateMaster RES flag', M.master, true] } },
    { iface: 'de.bmw.infotainment.climate.Climate2', fields: {
        statusAirConditionParkFunctions: ['Climate2 RES setup', M.setup, true] } },
    { iface: 'de.bmw.infotainment.vehicle.CDS', fields: {
        statusEngineStatus: ['Engine status', M.engine, true],
        statusEngineSpeed2: ['Engine speed', M.rpm, true],
        statusEngineTemperature: ['Coolant', M.coolant, true] } },
    { iface: 'de.bmw.infrastructure.VehicleInformation', fields: {
        DataPowerTrain2CRC: ['Start release (DME/DDE)', M.powertrain, false] } },     // notifier only
    { iface: 'de.bmw.infrastructure.VehicleCondition', fields: {
        VehicleCondition: ['Vehicle state', M.vehicleState, false] } },               // notifier only
];

mgu.run({ async start(ctx) {
    const { ui, log } = ctx, samples = Object.create(null), subs = Object.create(null), history = [];
    let busy = false, notice = 'Waiting for vehicle data', visible = true, page = 0;
    let ecu = null, ecuAt = null, diag = null;

    const sampleValue = (iface, f) => { const s = samples[iface + '.' + f]; return s ? s.value : null; };
    const currentVerdict = () => M.verdict({
        availability: sampleValue(groups[0].iface, 'statusAvailableParkingFunctionsRES'),
        setup: sampleValue(groups[1].iface, 'statusAirConditionParkFunctions'),
        ecu, checked: !!ecu,
    });

    const record = (g, f, v) => {
        const key = g.iface + '.' + f;
        let raw;
        try { raw = JSON.parse(JSON.stringify(v)); } catch (e) { raw = null; }
        const value = g.fields[f][1](raw);
        const old = samples[key];
        samples[key] = { value, raw, at: Date.now() };
        if (!old || old.value !== value) {
            history.push({ key, value, at: Date.now() });
            if (history.length > 100) history.shift();
            log.info(key + ': ' + value);
        }
    };

    async function connect() {
        for (const g of groups) {
            const handlers = {};
            Object.keys(g.fields).forEach((f) => { handlers[f] = (v) => record(g, f, v); });
            try { subs[g.iface] = await ctx.signals.watch(g.iface, '1', handlers, log); }
            catch (e) { subs[g.iface] = { error: String(e), available: false }; }
        }
        notice = 'Refresh = re-read signals, ECU check = read-only diagnosis';
    }

    async function refresh() {
        if (busy || !visible) return;
        busy = true; notice = 'Reading available providers...';
        try {
            for (const g of groups) {
                const sub = subs[g.iface];
                if (!visible) break;
                if (!sub || !sub.available || !sub.proxy) continue;
                for (const f of Object.keys(g.fields)) {
                    if (!visible) break;
                    if (!g.fields[f][2]) continue;           // no getter: wait for the next notification
                    try { record(g, f, await sub.proxy.getValue(f, 3000)); }
                    catch (e) { log.warn('Read ' + f + ': ' + e); }
                }
            }
            notice = 'Refresh finished; check age and provider status';
        } finally { busy = false; }
    }

    async function ecuCheck() {
        if (busy || !visible) return;
        busy = true; page = 1;
        try {
            if (!diag || !diag.p) {
                notice = 'Connecting to diagnostic transport...';
                diag = new Diag(ctx.signals, log);
                diag.quiet = true;
                await diag.init();
            }
            for (let i = 0; i < 30 && diag.p && !diag.available; i++) await new Promise((r) => setTimeout(r, 100));
            if (!diag.p || !diag.available) { notice = 'Diagnostic transport (TASU) unavailable'; return; }
            const probe = (addr, sid, data) => {
                const accept = sid === 0x22 ? (u) => (u[0] === 0x62 && u[1] === data[0] && u[2] === data[1]) || (u[0] === 0x7F && u[1] === 0x22)
                    : (u) => (u[0] === 0x59 && u[1] === data[0]) || (u[0] === 0x7F && u[1] === 0x19);
                return diag.physical(addr, sid, data, 5000, accept, { maxRetries: 2 });
            };
            ecu = await E.check(probe, (t) => { notice = t + '...'; });
            ecuAt = Date.now();
            const v = currentVerdict();
            log.info('RES ECU check: ' + v.head + ' - ' + v.why.join('; '));
            notice = 'ECU check finished; Export JSON saves the evidence';
        } catch (e) {
            notice = 'ECU check failed'; log.warn('ECU check: ' + e);
        } finally { busy = false; }
    }

    ui.onVisible((name, on) => { if (name === 'MAIN') visible = on; });
    ui.onClick('BTN_REFRESH', () => { refresh().catch((e) => log.warn(String(e))); });
    ui.onClick('BTN_ECU', () => { ecuCheck().catch((e) => log.warn(String(e))); });
    ui.onClick('BTN_PAGE', () => { page = page ? 0 : 1; });
    ui.onClick('BTN_EXPORT', () => {
        // The data directory is provisioned by MainApp and may be read-only on
        // the car; write straight into it like the settings store (no mkdir:
        // Node 8's fs.mkdirSync ignores {recursive} and throws EEXIST here).
        const target = path.join(ctx.dataDir, 'res-diagnostics.json');
        try {
            const providers = groups.map((g) => ({ iface: g.iface, available: !!(subs[g.iface] && subs[g.iface].available), error: subs[g.iface] && subs[g.iface].error || null }));
            const body = JSON.stringify({
                version: VERSION, at: new Date().toISOString(), readOnly: true,
                verdict: currentVerdict(), providers, samples, history,
                ecuCheck: ecu ? { at: new Date(ecuAt).toISOString(), ecus: ecu } : null,
            }, null, 2);
            fs.writeFileSync(target, body, 'utf8');
            if (fs.readFileSync(target, 'utf8') !== body) throw new Error('read-back mismatch');
            notice = 'Saved res-diagnostics.json (' + ctx.dataDir + ')';
            log.info('RES export: ' + target);
        } catch (e) {
            notice = 'Export failed: ' + (e && e.code ? e.code + ' ' : '') + (e && e.message || e) + ' [' + (ctx.storageInfo || '') + ']';
            log.warn('RES export failed: ' + target + ': ' + String(e));
        }
    });

    const COLORS = { 'NOT SUPPORTED': '#e07a6f', 'NOT ENABLED': '#eabf75', 'COMMUNICATION ERROR': '#e07a6f', ADVERTISED: '#7fd18b' };
    function draw() {
        const cv = ctx.canvas(1600, 520).clear('#0a101b');
        const txt = (s, x, y, size, color) => cv.text(t(String(s)), x, y, size, color || '#f5f7fb', { literal: true });
        txt('REMOTE START DIAGNOSTICS  /  ' + VERSION + (page ? '  /  ECU CHECK' : '  /  SIGNALS'), 45, 48, 28);
        txt('READ ONLY - Engine start disabled - Compatibility not established', 45, 82, 20, '#eabf75');
        let y = 100;
        const row = (label, value, meta, color) => {
            cv.roundRect(45, y, 1510, 44, 8, '#182333');
            txt(label, 65, y + 30, 21);
            txt(value, 560, y + 30, 21, color);
            if (meta) txt(meta, 1160, y + 30, 18, '#a6b5c9');
            y += 48;
        };
        if (!page) {
            for (const g of groups) {
                const sub = subs[g.iface];
                for (const f of Object.keys(g.fields)) {
                    const s = samples[g.iface + '.' + f], age = s ? Math.max(0, Math.floor((Date.now() - s.at) / 1000)) : null;
                    const provider = !sub ? 'Connecting' : sub.error ? 'Provider error' : sub.available ? 'Connected' : 'Unavailable';
                    row(g.fields[f][0], s ? s.value : 'No data', provider + (age === null ? '' : ' / ' + age + 's ago'));
                }
            }
        } else {
            const v = currentVerdict();
            row('Verdict', v.head, ecuAt ? 'checked ' + Math.floor((Date.now() - ecuAt) / 1000) + 's ago' : 'not checked', COLORS[v.head]);
            for (const name of ['BDC', 'DDE', 'IHKA']) {
                const r = ecu && ecu[name];
                let val = 'Not checked';
                if (r) {
                    val = r.error ? 'No answer' : (r.sgbd || r.index || 'answered') + ', DTC ' + r.dtcRead + ' (' + (r.dtcCount || 0) + ')';
                    if (name === 'IHKA' && !r.error) val += ', menu ' + (r.menu || r.menuRead);
                    if (name === 'DDE' && !r.error) val += ', RES log ' + (r.history ? r.history.totalTimeS + ' s' : r.historyRead);
                    if (name === 'BDC' && !r.error) val += ', info ' + r.infoRead + ' (' + (r.infoCount || 0) + ')';
                }
                const resCount = r ? (r.resDtcs || []).length + (r.resInfo || []).length : 0;
                row(name + ' 0x' + M.hex(M.ECUS[name].addr), val, resCount ? resCount + ' RES entries' : '');
            }
            v.why.slice(0, 4).forEach((w) => { txt('- ' + w, 65, y + 26, 19, '#d7dfeb'); y += 32; });
        }
        txt(notice, 45, 500, 19, '#a6b5c9');
        return ui.image('MAIN_GFX', cv);
    }
    ctx.loop('MAIN', 2, draw);
    draw().catch((e) => log.warn(String(e)));
    connect().catch((e) => { notice = 'Connection error'; log.warn(String(e)); });
} });
