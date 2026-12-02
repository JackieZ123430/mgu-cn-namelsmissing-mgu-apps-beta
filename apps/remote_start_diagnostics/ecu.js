'use strict';
/**
 * Read-only ECU check for Remote Start Diagnostics.
 *
 * Only these UDS requests can leave this module, enforced by assertReadOnly():
 *   0x22 ReadDataByIdentifier for the DIDs in READ_DIDS
 *   0x19 02 0C ReadDTCInformation (stored + confirmed DTCs)
 *   0x19 17 0C 01 ReadDTCInformation, user-defined memory 1 = BMW info memory
 *                 (exactly what job IS_LESEN in BDC_G05.prg sends; BDC only)
 * No session change, no 0x2E write, no 0x31 routine (the BDC's 0xA5F0 RES routine
 * only deletes the history and is deliberately not used), no 0x2F actuation.
 *
 * probe(addr, sid, data) -> Promise<UDS reply bytes | null>; supplied by main.js
 * (kit/diag physical request) or by the tests.
 */
const M = require('./model');

const DID = { ident: 0xF150, ihkaRes: 0xE410, ddeResHistory: 0x4162 };
const READ_DIDS = [DID.ident, DID.ihkaRes, DID.ddeResHistory];
const DTC_REQUEST = [0x02, 0x0C];
const INFO_REQUEST = [0x17, 0x0C, 0x01];

function assertReadOnly(sid, data) {
    if (sid === 0x22 && data.length === 2 && READ_DIDS.indexOf((data[0] << 8) | data[1]) >= 0) return;
    if (sid === 0x19 && data.length === 2 && data[0] === DTC_REQUEST[0] && data[1] === DTC_REQUEST[1]) return;
    if (sid === 0x19 && data.length === 3 && data[0] === INFO_REQUEST[0] && data[1] === INFO_REQUEST[1] && data[2] === INFO_REQUEST[2]) return;
    throw new Error('blocked non-read request 0x' + M.hex(sid));
}

/** Reply to a 0x22 read -> { state: ok|nrc|timeout|error, payload?, nrc? } */
function didResult(did, uds) {
    if (!uds || !uds.length) return { state: 'timeout' };
    if (uds[0] === 0x62 && uds[1] === (did >> 8) && uds[2] === (did & 0xFF)) return { state: 'ok', payload: uds.slice(3) };
    if (uds[0] === 0x7F && uds[1] === 0x22) return { state: 'nrc', nrc: uds[2] };
    return { state: 'error' };
}

/** Reply to 0x19 02 0C -> { state, dtcs: [{code,status}] } */
function dtcResult(uds) {
    if (!uds || !uds.length) return { state: 'timeout', dtcs: [] };
    if (uds[0] === 0x7F) return { state: 'nrc', nrc: uds[2], dtcs: [] };
    if (uds[0] !== 0x59 || uds[1] !== 0x02) return { state: 'error', dtcs: [] };
    const out = [];
    for (let i = 3; i + 4 <= uds.length; i += 4) {
        out.push({ code: M.hex(((uds[i] << 16) | (uds[i + 1] << 8) | uds[i + 2]) >>> 0, 6), status: uds[i + 3] });
    }
    return { state: 'ok', dtcs: out };
}

/** Reply to 0x19 17 0C 01 -> { state, dtcs }. Layout (ISO 14229):
 *  59 17 <memorySelection> <statusAvailabilityMask> { DTC(3) status(1) }* */
function infoResult(uds) {
    if (!uds || !uds.length) return { state: 'timeout', dtcs: [] };
    if (uds[0] === 0x7F) return { state: 'nrc', nrc: uds[2], dtcs: [] };
    if (uds[0] !== 0x59 || uds[1] !== 0x17 || uds[2] !== INFO_REQUEST[2]) return { state: 'error', dtcs: [] };
    const out = [];
    for (let i = 4; i + 4 <= uds.length; i += 4) {
        out.push({ code: M.hex(((uds[i] << 16) | (uds[i + 1] << 8) | uds[i + 2]) >>> 0, 6), status: uds[i + 3] });
    }
    return { state: 'ok', dtcs: out };
}

/** Run the whole check; never throws. onStep(text) reports progress for the screen. */
async function check(probe, onStep) {
    const step = onStep || function () {};
    const safe = async function (addr, sid, data) {
        assertReadOnly(sid, data);
        try { return await probe(addr, sid, data); } catch (e) { return null; }
    };
    const out = {};
    for (const name of Object.keys(M.ECUS)) {
        const e = M.ECUS[name], r = { addr: '0x' + M.hex(e.addr) };
        out[name] = r;
        step('Reading ' + name + ' identity');
        const id = didResult(DID.ident, await safe(e.addr, 0x22, [DID.ident >> 8, DID.ident & 0xFF]));
        r.ident = id.state;
        if (id.state === 'ok') {
            r.index = M.sgbdIndex(id.payload);
            r.sgbd = e.sgbd[r.index] || null;
        } else if (id.state === 'timeout') {
            r.error = 'no answer';
            continue;                                  // ECU silent: skip its other reads
        }
        if (name === 'IHKA') {
            step('Reading IHKA RES menu (E410)');
            const m = didResult(DID.ihkaRes, await safe(e.addr, 0x22, [0xE4, 0x10]));
            r.menuRead = m.state === 'nrc' ? 'NRC 0x' + M.hex(m.nrc) : m.state;
            // decoded only for the variant whose SGBD defines E410
            r.menu = m.state === 'ok' && r.sgbd === 'IHKA_G05' ? M.ihkaMenu(m.payload) : null;
            if (m.state === 'ok') r.menuRaw = m.payload.slice(0, 8).map(function (b) { return M.hex(b); }).join(' ');
        }
        if (name === 'DDE') {
            step('Reading DDE RES history (4162)');
            const h = didResult(DID.ddeResHistory, await safe(e.addr, 0x22, [0x41, 0x62]));
            r.historyRead = h.state === 'nrc' ? 'NRC 0x' + M.hex(h.nrc) : h.state;
            r.history = h.state === 'ok' ? M.ddeHistory(h.payload) : null;
        }
        step('Reading ' + name + ' fault memory');
        const f = dtcResult(await safe(e.addr, 0x19, DTC_REQUEST.slice()));
        r.dtcRead = f.state === 'nrc' ? 'NRC 0x' + M.hex(f.nrc) : f.state;
        r.dtcCount = f.dtcs.length;
        r.resDtcs = M.resDtcs(name, f.dtcs);
        if (name === 'BDC') {
            // 031181/031182/8040DA/8040DB are IORTTEXTE (info memory), not fault memory
            step('Reading BDC info memory');
            const i = infoResult(await safe(e.addr, 0x19, INFO_REQUEST.slice()));
            r.infoRead = i.state === 'nrc' ? 'NRC 0x' + M.hex(i.nrc) : i.state;
            r.infoCount = i.dtcs.length;
            r.resInfo = M.resDtcs(name, i.dtcs);
        }
    }
    return out;
}

module.exports = { check, assertReadOnly, didResult, dtcResult, infoResult, DID, INFO_REQUEST };
