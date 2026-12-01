'use strict';
const assert = require('assert');
const M = require('./model');
// ClimateMaster.statusAvailableParkingFunctionsRES is ONE struct (catalog); arrays stay accepted
assert.strictEqual(M.availability({ availabilityParkingFctRES: 2, priorityClientID: 0 }), 'RES advertised');
assert.strictEqual(M.availability({ availabilityParkingFctRES: 'REMOTE_ENGINGE_START' }), 'RES advertised');
assert.strictEqual(M.availability({ availabilityParkingFctRES: 1 }), 'RES not advertised');
assert.strictEqual(M.availability({ availabilityParkingFctRES: 255 }), 'Unknown value');
assert.strictEqual(M.availability([{ availabilityParkingFctRES: 2 }]), 'RES advertised');
assert.strictEqual(M.availability([]), 'RES not advertised');
assert.strictEqual(M.availability(null), 'Unknown format');
assert.strictEqual(M.setup({ statusSetupRemoteStart: 2 }), 'On');
assert.strictEqual(M.setup({ statusSetupRemoteStart: 3 }), 'Unknown (unfilled)');
assert.strictEqual(M.setup(null), 'Unknown value');
assert.strictEqual(M.engine({ statusEngineRunDrive: 2 }), 'Running');
assert.strictEqual(M.engine({ statusEngineRunDrive: 'MOTOR_AUS' }), 'Off');
assert.strictEqual(M.master(false), 'False');
assert.strictEqual(M.master(0), 'Unknown value');
assert.strictEqual(M.rpm({ actualValueRPMEngineCrankshaft: 3200 }), '800 rpm');
assert.strictEqual(M.rpm({ actualValueRPMEngineCrankshaft: 65535 }), 'Unknown value');
assert.strictEqual(M.coolant({ temperatureEngineDrive: 138 }), '90 °C');
assert.strictEqual(M.coolant({ temperatureEngineDrive: 255 }), 'Unknown value');
assert.strictEqual(M.startRelease({ releaseEngineStart: 2 }), 'Start allowed');
assert.strictEqual(M.gear({ statusGearSelectionDrive: 3 }), 'P');
assert.strictEqual(M.gear({ statusGearSelectionDrive: '_3' }), 'D3');
assert.strictEqual(M.gear({ statusGearSelectionDrive: 7 }), 'D3');
assert.strictEqual(M.vehicleState({ statusConditionVehicle: 'WOHNEN' }), 'Residing');
assert.strictEqual(M.ihkaMenu([0xFE]), 'not coded');
const h = M.ddeHistory([0, 12].concat(new Array(28).fill(0)).map((b, i) => i === 11 ? 0xFF : i === 10 ? 0xFF : b));
assert.strictEqual(h.totalTimeS, 60);                  // 12 * 5 s
assert.strictEqual(h.baseBatteryBalanceLastAs, -5);    // signed 0xFFFF * 5 As
assert.strictEqual(M.ddeHistory([1, 2]), null);
console.log('28 decoder checks passed');
