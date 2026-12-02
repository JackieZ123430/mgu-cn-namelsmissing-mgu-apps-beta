# Remote Start Diagnostics 0.2.2 (experimental)

Read-only diagnostic app for ID7. It does not start or stop the engine, write codings, change diagnostic sessions or run routines. Its only purpose is to find out whether the car supports Remote Engine Start (RES) natively and, if not, which control unit stops it.

## Page 1: Signals (SOME/IP)

Layouts checked against `reference/someip-interfaces.json` (all instance 1):

| Row | Interface.field | Notes |
|---|---|---|
| RES availability | ClimateMaster.statusAvailableParkingFunctionsRES | **one struct**, not an array (0.1.0 bug: always showed "Unknown format") |
| ClimateMaster RES flag | ClimateMaster.parkingFunctionsRES | Bool |
| Climate2 RES setup | Climate2.statusAirConditionParkFunctions.statusSetupRemoteStart | on/off setting, not proof of running |
| Engine status / speed / coolant | CDS statusEngineStatus, statusEngineSpeed2 (x0.25 rpm), statusEngineTemperature (-48 °C) | scaling as in kit/runtime/car.js |
| Start release | VehicleInformation.DataPowerTrain2CRC: releaseEngineStart, statusInterlockStarterDrive, statusGearSelectionDrive | notifier only, may stay "No data" |
| Vehicle state | VehicleCondition.statusConditionVehicle | Parked / Residing / Driving ... |

## Page 2: ECU check (UDS, read-only)

`ECU check` sends only these requests (enforced in `ecu.js`, anything else throws):

| ECU | Request | Source |
|---|---|---|
| BDC 0x40, DDE 0x12, IHKA 0x78 | 0x22 F150 identity (SGBD index) | as in g21_wheelheat |
| IHKA 0x78 | 0x22 E410 RES_HMI_CUSTOMER_REQUEST (not activated / activated / **not coded**) | IHKA_G05.prg; decoded only for IHKA_G05 |
| DDE 0x12 | 0x22 4162 FEPM_HISTORIE_REMOTESTART (total remote-start running time, battery balance) | D83BX7C0.prg (B47 G2x) |
| all three | 0x19 02 0C stored DTCs, filtered for RES codes | see below |
| BDC 0x40 | 0x19 17 0C 01 info memory (user-defined memory 1), filtered for RES codes | same request as job IS_LESEN in BDC_G05.prg |

RES fault codes looked for:

- DDE `340800` FSC (enabling code) for RES activation invalid, `33C600` safety shutdown during remote start, `CD976E/F` IHKA stationary-climate message invalid/timeout
- IHKA `80132F` remote engine start not possible / aborted
- BDC `031181`, `031182` (EWS RES), `8040DA`, `8040DB` (RES requests). All four are info-memory entries (IORTTEXTE), so since 0.2.2 they are read with 0x19 17 0C 01. `031181` (RES challenge while RES inactive) sets the verdict to NOT ENABLED; `8040DB` shows the BDC saw a key triple press as a RES request.

Not used on purpose: BDC routine 0xA5F0 (deletes the RES history), E410 write, KLEMMENSCHALTER, WERKSSTART.

## Verdict

NOT SUPPORTED, NOT ENABLED, COMMUNICATION ERROR, NOT CHECKED or ADVERTISED, with every reason listed. ADVERTISED means only that the car offers RES on the bus; a real start is not proven.

## Test

Open with the ignition on, parked outdoors. Press Refresh, then ECU check, then Export JSON. `res-diagnostics.json` (app data directory, path in the log) holds the verdict, raw samples, provider states, state changes and the ECU check results.

`node tests/remote_start_diagnostics.test.js` runs decoder, read-only guard, ECU check and verdict tests.

## Limits

Built with the SDK from x_call 4.25.3 and started in `kit/tools/emu.js`; not yet run on the car. The DDE history layout comes from D83BX7C0 and is applied to whatever DDE answers. The BDC RES blocker reason (environment condition 0xE373, TAB_RES_VERHINDERER) sits in the info-memory detail record; IS_LESEN_DETAIL builds that request at run time, so it is not read until the exact request is confirmed.
