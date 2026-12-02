'use strict';
/**
 * Pure decoders for Remote Start Diagnostics. No I/O, Node 8 compatible.
 *
 * SOME/IP layouts checked against reference/someip-interfaces.json:
 *   ClimateMaster.statusAvailableParkingFunctionsRES  struct { availabilityParkingFctRES enum, priorityClientID }
 *   ClimateMaster.parkingFunctionsRES                 Bool
 *   Climate2.statusAirConditionParkFunctions          struct { ..., statusSetupRemoteStart enum, ... }
 *   CDS.statusEngineStatus                            struct { statusEngineRunDrive enum }
 *   CDS.statusEngineSpeed2                            struct { actualValueRPMEngineCrankshaft UInt16 } (x0.25 rpm, kit/car.js)
 *   CDS.statusEngineTemperature                       struct { temperatureEngineDrive UInt8, ... } (-48 degC, kit/car.js)
 *   VehicleInformation.DataPowerTrain2CRC             struct { ..., statusInterlockStarterDrive, statusGearSelectionDrive, releaseEngineStart, ... }
 *   VehicleCondition.VehicleCondition                 struct { ..., statusConditionVehicle enum, ... }
 *
 * UDS layouts checked against the SGBDs BDC_G05, D83BX7C0 (B47 G2x) and IHKA_G05.
 */

function enumText(v, items) {
    if (typeof v === 'string' && Object.prototype.hasOwnProperty.call(items, v)) return v;
    if (Number.isInteger(v)) return Object.keys(items).find(function (k) { return items[k] === v; }) || null;
    return null;
}
function lookup(v, items, labels) {
    const x = enumText(v, items);
    return x && labels[x] ? labels[x] : 'Unknown value';
}

// --- SOME/IP ---------------------------------------------------------------

const AVAIL = { AUTO_MODE_CPF: 1, REMOTE_ENGINGE_START: 2 };   // sic: BMW's catalog spells it ENGINGE
function availOne(x) { return enumText(x && x.availabilityParkingFctRES, AVAIL); }
/** The field is ONE struct. An array (seen in older notes) is accepted too. */
function availability(v) {
    const list = Array.isArray(v) ? v : (v && typeof v === 'object' ? [v] : null);
    if (!list) return 'Unknown format';
    if (!list.length) return 'RES not advertised';
    const vals = list.map(availOne);
    if (vals.indexOf('REMOTE_ENGINGE_START') >= 0) return 'RES advertised';
    if (vals.every(function (x) { return x === 'AUTO_MODE_CPF'; })) return 'RES not advertised';
    return 'Unknown value';
}

function setup(v) {
    return lookup(v && v.statusSetupRemoteStart,
        { KEINE_AKTION_NICHT_VERFUEGBAR: 0, REMOTE_ENGINE_START_AUS: 1, REMOTE_ENGINE_START_EIN: 2, SIGNAL_UNBEFUELLT: 3 },
        { KEINE_AKTION_NICHT_VERFUEGBAR: 'Not available / no action', REMOTE_ENGINE_START_AUS: 'Off', REMOTE_ENGINE_START_EIN: 'On', SIGNAL_UNBEFUELLT: 'Unknown (unfilled)' });
}

const ENGINE = { MOTOR_AUS: 0, MOTOR_STARTET: 1, MOTOR_LAEUFT: 2, SIGNAL_UNGUELTIG: 3 };
const ENGINE_TXT = { MOTOR_AUS: 'Off', MOTOR_STARTET: 'Starting', MOTOR_LAEUFT: 'Running', SIGNAL_UNGUELTIG: 'Invalid' };
function engine(v) { return lookup(v && v.statusEngineRunDrive, ENGINE, ENGINE_TXT); }

function master(v) { return v === true ? 'True' : v === false ? 'False' : 'Unknown value'; }

function rpm(v) {
    const n = v && v.actualValueRPMEngineCrankshaft;
    return Number.isInteger(n) && n >= 0 && n < 65535 ? Math.round(n * 0.25) + ' rpm' : 'Unknown value';
}

function coolant(v) {
    const n = v && v.temperatureEngineDrive;
    return Number.isInteger(n) && n >= 0 && n < 255 ? (n - 48) + ' °C' : 'Unknown value';
}

/** VehicleInformation.DataPowerTrain2CRC (notifier only; may never arrive on some cars). */
function startRelease(v) {
    return lookup(v && v.releaseEngineStart,
        { KEIN_MOTORSTART: 0, MOTORSTART_S__MINUS_STOP_VERZOEGERT: 1, MOTORSTART_ZULASSEN: 2, SIGNAL_UNGUELTIG: 3 },
        { KEIN_MOTORSTART: 'No engine start', MOTORSTART_S__MINUS_STOP_VERZOEGERT: 'Start/stop delayed', MOTORSTART_ZULASSEN: 'Start allowed', SIGNAL_UNGUELTIG: 'Invalid' });
}
function interlock(v) {
    return lookup(v && v.statusInterlockStarterDrive,
        { KEIN_MOTORSTART: 0, MOTORSTART_ZULASSEN__MINUS__GETRIEBE_IN_N: 1, MOTORSTART_ZULASSEN__MOTORSTOP_ZULASSEN__MINUS__GETRIEBE_IN_P: 2, SIGNAL_UNGUELTIG: 3 },
        { KEIN_MOTORSTART: 'Blocked', MOTORSTART_ZULASSEN__MINUS__GETRIEBE_IN_N: 'Allowed (gear N)', MOTORSTART_ZULASSEN__MOTORSTOP_ZULASSEN__MINUS__GETRIEBE_IN_P: 'Allowed (gear P)', SIGNAL_UNGUELTIG: 'Invalid' });
}
const GEARS = { INITIALISIERUNG: 0, N: 1, R: 2, P: 3, NP: 4, _1: 5, _2: 6, _3: 7, _4: 8, _5: 9, _6: 10, _7: 11, _8: 12, _9: 13, SIGNAL_UNGUELTIG: 15 };
function gear(v) {
    const x = enumText(v && v.statusGearSelectionDrive, GEARS);
    if (!x) return 'Unknown value';
    const n = GEARS[x];
    if (n >= 5 && n <= 13) return 'D' + (n - 4);
    return ({ INITIALISIERUNG: 'Initialising', N: 'N', R: 'R', P: 'P', NP: 'N or P', SIGNAL_UNGUELTIG: 'Invalid' })[x];
}
function powertrain(v) {
    return startRelease(v) + ' / interlock ' + interlock(v) + ' / gear ' + gear(v);
}

function vehicleState(v) {
    return lookup(v && v.statusConditionVehicle,
        { PARKEN_BN_NIO: 1, PARKEN_BN_IO: 2, STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 3, WOHNEN: 5, PRUEFEN_ANALYSE_DIAGNOSE: 7, FAHRBEREITSCHAFT_HERSTELLEN: 8, FAHREN: 10, FAHRBEREITSCHAFT_BEENDEN: 12, SIGNAL_UNBEFUELLT: 15 },
        { PARKEN_BN_NIO: 'Parked (power low)', PARKEN_BN_IO: 'Parked', STANDFUNKTIONEN_KUNDE_NICHT_IM_FZG: 'Stationary functions', WOHNEN: 'Residing', PRUEFEN_ANALYSE_DIAGNOSE: 'Diagnosis', FAHRBEREITSCHAFT_HERSTELLEN: 'Getting ready to drive', FAHREN: 'Driving', FAHRBEREITSCHAFT_BEENDEN: 'Ending drive readiness', SIGNAL_UNBEFUELLT: 'Unknown (unfilled)' });
}

// --- UDS (read-only) ------------------------------------------------------

const ECUS = {
    BDC: { addr: 0x40, sgbd: { '0F2680': 'BDC_G05', '0F2050': 'BDC_G11', '0F19C0': 'BDC' } },
    DDE: { addr: 0x12, sgbd: {} },
    IHKA: { addr: 0x78, sgbd: { '0F2830': 'IHKA_G05', '0F2838': 'IHKA_G09', '0F21B0': 'IHKA_G11' } },
};

/** Fault/info codes that concern RES, by ECU (SGBD FORTTEXTE / IORTTEXTE). */
const RES_CODES = {
    BDC: {
        '031181': 'EWS: RES challenge received while RES function inactive',
        '031182': 'EWS: RES function active outside residing/stationary functions',
        '8040DA': 'Remote start requested via display key',
        '8040DB': 'Remote start requested via key triple press',
    },
    DDE: {
        '33C600': 'Safety shutdown during remote start',
        '340800': 'FSC (enabling code) for RES activation is invalid',
        'CD976E': 'IHKA stationary-climate message invalid',
        'CD976F': 'IHKA stationary-climate message timeout',
    },
    IHKA: {
        '80132F': 'Stationary climate: remote engine start not possible / aborted',
    },
};

/** IHKA_G05 0x22 E410 STAT_RES_HMI_CUSTOMER_REQUEST_ACTIVE (TAB_STATUS_RES_CUSTOMER_REQUEST). */
function ihkaMenu(payload) {
    if (!payload || !payload.length) return null;
    return ({ 0x00: 'not activated', 0x01: 'activated', 0xFE: 'not coded', 0xFF: 'invalid' })[payload[0]] || 'unknown 0x' + payload[0].toString(16);
}

/** D83BX7C0 0x22 4162 FEPM_HISTORIE_REMOTESTART: 15 big-endian 16-bit values. */
const DDE_HIST = [
    ['totalTimeS', 5, false], ['timeGeneratorExhaustedS', 1, false], ['timeGeneratorStrainedS', 1, false],
    ['timeBalanceExhaustedS', 1, false], ['timeBalanceStrainedS', 1, false], ['baseBatteryBalanceLastAs', 5, true],
    ['baseBatteryChargeAh', 1, false], ['baseBatteryDischargeAs', 1, false], ['powerBatteryBalanceLastAs', 5, true],
    ['powerBatteryChargeAh', 1, false], ['powerBatteryDischargeAs', 1, false], ['timeLoadNeutralS', 1, false],
    ['timeLoadLowS', 1, false], ['timeLoadUnusedS', 1, false], ['timeLoadInvalidS', 1, false],
];
function ddeHistory(payload) {
    if (!payload || payload.length < 2 * DDE_HIST.length) return null;
    const out = {};
    DDE_HIST.forEach(function (d, i) {
        let n = (payload[2 * i] << 8) | payload[2 * i + 1];
        if (d[2] && n >= 0x8000) n -= 0x10000;
        out[d[0]] = n * d[1];
    });
    return out;
}

const hex = function (n, w) { return Number(n).toString(16).toUpperCase().padStart(w || 2, '0'); };

/** F150 identity reply payload -> SGBD index ('0F2680') */
function sgbdIndex(payload) {
    return payload && payload.length >= 3 ? payload.slice(0, 3).map(function (b) { return hex(b); }).join('') : null;
}

/** RES-related entries out of a parsed 0x19 reply list [{code, status}]. */
function resDtcs(ecu, dtcs) {
    const table = RES_CODES[ecu] || {};
    return (dtcs || []).filter(function (d) { return table[d.code]; })
        .map(function (d) { return { code: d.code, status: d.status, text: table[d.code] }; });
}

/**
 * Overall verdict. Categories as planned: not supported, not enabled,
 * conditions not met, communication error, advertised (not yet proven).
 * Every reason is listed; the headline takes the first that applies.
 */
function verdict(s) {
    const why = [];
    let head = null;
    const set = function (h, r) { if (!head) head = h; why.push(r); };
    const ecu = s.ecu || {};
    const dde = ecu.DDE || {}, ihka = ecu.IHKA || {}, bdc = ecu.BDC || {};
    const resDtc = [].concat(dde.resDtcs || [], ihka.resDtcs || [], bdc.resDtcs || [], bdc.resInfo || []);
    const has = function (c) { return resDtc.some(function (d) { return d.code === c; }); };

    if (resDtc.some(function (d) { return d.code === '340800'; }))
        set('NOT ENABLED', 'DDE reports an invalid FSC for RES activation');
    if (has('031181')) set('NOT ENABLED', 'BDC: RES request reached the car while its RES function is inactive (coded out)');
    if (ihka.menu === 'not coded') set('NOT SUPPORTED', 'IHKA: RES menu not coded');
    if (s.availability === 'RES not advertised') set('NOT SUPPORTED', 'ClimateMaster does not advertise RES');
    if (s.setup === 'Not available / no action') set('NOT SUPPORTED', 'Climate2 reports RES setup not available');
    if (ihka.menu === 'not activated' || s.setup === 'Off') set('NOT ENABLED', 'RES is switched off in the climate menu');
    if (has('8040DB')) why.push('BDC logged a remote-start request by key triple press');
    if (has('8040DA')) why.push('BDC logged a remote-start request by display key');
    if (has('031182')) why.push('BDC: RES was active outside residing/stationary functions');
    if (dde.history && dde.history.totalTimeS > 0) why.push('DDE has logged ' + dde.history.totalTimeS + ' s of remote-start running');
    const commFail = ['BDC', 'DDE', 'IHKA'].filter(function (k) { return ecu[k] && ecu[k].error; });
    if (commFail.length) set('COMMUNICATION ERROR', 'No diagnostic answer from ' + commFail.join(', '));
    if (!s.checked && !s.availability) set('NOT CHECKED', 'Run the ECU check while the ignition is on');
    if (s.availability === 'RES advertised' && !head) {
        head = 'ADVERTISED';
        why.push('RES is advertised; a real start has not been proven');
    }
    if (!head) head = 'UNKNOWN';
    if (!why.length) why.push('Not enough data yet');
    return { head: head, why: why };
}

module.exports = {
    availability, setup, engine, master, rpm, coolant, startRelease, interlock, gear, powertrain, vehicleState,
    ECUS, RES_CODES, ihkaMenu, ddeHistory, sgbdIndex, resDtcs, verdict, hex,
};
