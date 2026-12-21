# AI Assistant Guidance — Data Preparation Rules Template

This file is the **primary, tool-agnostic source of guidance** for any AI coding
assistant (GitHub Copilot, Claude, Cursor, etc.) working in this repository.
Tool-specific files such as `.github/copilot-instructions.md` are thin wrappers
that point here.

## What this repository is

A development template for authoring **Cumulocity Data Preparation rules** in an
IDE instead of the Cumulocity UI. Each rule transforms raw device messages
(e.g. MQTT payloads) into Cumulocity domain objects (measurements, alarms,
events, operations) — or sends messages back to devices.

Rules are written in **TypeScript** for full type-checking and IntelliSense, then
bundled to a single ES2023 Javascript file at deploy/test time.

## Repository layout

```
rules/<rule-name>/            # one folder per rule; folder name = rule name on the platform
  data-prep.yaml              # rule configuration (transport, topic, metadata)
  smartFunction.ts            # the rule logic — exports onMessage(), and optionally onDeviceCreate()
  tests/<name>.yaml           # platform test cases (one named test per file)
eslint.config.js              # lint rules flagging globals unavailable in the runtime
tsconfig.json                 # type-check configuration for rules/**/*.ts
typedoc.json                  # TypeScript API reference generation (npm run docs)
.vscode/                      # workspace settings (YAML schema mapping) and extension recommendations
.github/workflows/            # CI (check, lint, validate) and CD (test, deploy)
```

The type declarations, JSON Schemas (`schemas/data-prep.schema.json`,
`schemas/test-case.schema.json`) and the validate / create-rule / test / deploy
CLI scripts are not in this repository: they ship in the `@c8y/dataprep-types`
npm package, under `node_modules/@c8y/dataprep-types/`. The `npm run` scripts are
thin wrappers around its `dataprep-*` binaries.

## The Smart Function runtime (CRITICAL for correct rule code)

The runtime executing `onMessage` is a **restricted Javascript sandbox**. It is
**not** Node.js and **not** a browser.

**Available:**
- ES2023 language features and standard built-in objects (`JSON`, `Math`, `Date`,
  `Array`, `Object`, `Map`, `Set`, `String`, `Number`, `RegExp`, etc.)
- Platform-provided globals: `console`, `TextDecoder`, `TextEncoder`, `Base64`,
  `OPCUACodec` (see [Decoding binary payloads](#decoding-binary-payloads-codecs))
- Importable bundled codec libraries: `cbor2.js`, `protobufjs.js`

**NOT available — do not use these in rule code:**
- Network: `fetch`, `XMLHttpRequest`
- Timers: `setTimeout`, `setInterval`, `clearTimeout`, `clearInterval`
- Node.js APIs: `process`, `Buffer`, `require`, `module`, `__dirname`, `__filename`, `fs`, etc.
- Browser/DOM APIs (`window`, `document`, ...)
- Dynamic code execution: `eval`, `new Function`

`npm run lint` and `npm run check` flag most of these offline.

## The `onMessage` function

Every `smartFunction.ts` exports exactly one function with this signature:

```typescript
import type { DeviceMessage, DataPrepContext, CumulocityObject } from '@c8y/dataprep-types';

export function onMessage(msg: DeviceMessage, context: DataPrepContext): (CumulocityObject | DeviceMessage)[] {
  // decode msg.payload (a Uint8Array), build outputs, return them
  return [];
}
```

- **Input** `msg: DeviceMessage` — `payload` is a `Uint8Array` (decode with
  `new TextDecoder().decode(msg.payload)`); also `topic`, `transportID`, optional
  `clientID`, `time`, `transportFields`.
- **Output** — an array of `CumulocityObject` (`Measurement`, `Alarm`, `Event`,
  `Operation`, `ManagedObject`) and/or `DeviceMessage` items. Each `CumulocityObject` must include an
  `externalSource` array identifying the device (see [Device external IDs](#device-external-ids)).
- Return `[]` to produce no output for a message.

## Device external IDs

Keep the external IDs that existing rule code builds from the message as they are,
even one without the client ID, unless asked to change them: a changed ID no longer
matches the device already in Cumulocity, so a duplicate device would be created. An
output or an `onDeviceCreate` added for a device the code already names uses the ID
the code builds for it. An ID the code can't build, such as one read from a property
the message doesn't have, isn't kept: replace it as described below.

Every other device external ID, which is one for a device the existing code doesn't
name yet or one you are asked to change, must contain `msg.clientID`. It comes
from the sender's connection, not from the message content, so an ID built only
from the payload or topic would let any device that can publish to the topic send
data as another device, just by changing that field.

- For the device that sent the message, use `msg.clientID` itself.
- For an ID read from the payload or topic, such as a serial number field or a
  sensor behind a gateway, use the client ID, a colon and that ID:
  `` `${msg.clientID}:${data.sensorId}` ``.
- `clientID` is optional on `DeviceMessage` only because outgoing broadcast
  messages leave it unset; it is always set on received messages, so use
  `msg.clientID!` rather than a fallback such as `msg.topic`.
- If an ID read from the payload or topic is missing, throw an error rather than
  building an external ID without it.
- Do this even when asked to use a payload or topic field as the external ID, and
  say that the client ID was added and why.

## The optional `onDeviceCreate` function

Without it, an output whose external ID has no managed object gets a default device. A rule
can also export `onDeviceCreate` to decide what is created; only add it when asked to
customize device creation:

```typescript
import type { DeviceMessage, DataPrepContext, ExternalId, CreateDevice, CreateAsset, CreateGroup } from '@c8y/dataprep-types';

export function onDeviceCreate(msg: DeviceMessage, externalId: ExternalId, context: DataPrepContext): (CreateDevice | CreateAsset | CreateGroup)[] {
  return [{ cumulocityType: 'device', externalSource: [externalId], payload: { name: `Sensor ${externalId.externalId}` } }];
}
```

- Called once per missing external ID, with the message that produced the output.
- A device's external ID follows [Device external IDs](#device-external-ids): one that
  `onMessage` already builds stays as it is, and a new one uses `msg.clientID`.
- Return `CreateDevice`, `CreateAsset` and `CreateGroup` objects; one must carry the
  `externalId` it was called with.
- A parent comes earlier in the array, is returned by another call for the same message, or
  already exists. A parent device is given as the object itself or its external ID
  (`parentDevice`); an existing parent asset as `{ externalAssetId }`, never a bare string
  (`parentAssets`). A group is given in a device's `parentAssets`, as the object itself or as
  `{ path, rootAsset? }`, and can't be a `parentDevice`.
- Each entry in `parentAssets` is a separate direct parent, not a path.
  Nesting comes from the parents themselves: a group's `path`, or an asset's own `parentAssets`.
- An asset has one required ID, `externalAssetId` (its external ID of type `c8y_Asset`), not
  `externalSource`, and its parents must be assets. `type` is optional.
- A group has no external IDs: it is named by `{ path, rootAsset? }`, where `path` is an array of
  group names from the top level, or from `rootAsset` if the path starts in an asset. A
  `CreateGroup` has it as `groupPath`, and is found, or created if missing. In `parentAssets`,
  `{ path, rootAsset? }` names an existing group, or one a `CreateGroup` earlier in the array or
  another call for the same message returns; it is never created itself. An asset object as
  `rootAsset` must be earlier in the array.
  `rootAsset` is an existing asset's `{ externalAssetId }` or an asset object. A device joins a
  group in its `parentAssets`; an asset can't be in a group.
- A group has no `parentAssets`. Its payload can't set `name`, or a `type` other than the one its
  position gives; either makes the result invalid. If a result returns a path and a longer path
  starting with it (`['A']` and `['A', 'B']`), the shorter comes first.
- Give every asset a `name` in its `payload`, since the result is invalid without one, and every
  device one too: without one, Cumulocity shows a generic name that users can't tell apart.
- An object that already exists is reused, with any new external IDs bound to it, but isn't
  linked to the parents named for it: its links are left as they are. In a test, an object an
  earlier input created is treated the same way.
- Return `[]` to create nothing; the outputs for that ID are discarded, as are other rules'
  outputs for that ID from the same message.
- Only a device can have `parentDevice`. `owner`, if set, must be a
  user in the tenant.
- Don't set the marker fragments (`c8y_IsDevice`, `c8y_IsAsset`, `c8y_IsDeviceGroup`); Data
  Preparation adds them.
- A thrown error or an invalid result raises a `c8y_DataPrep_DeviceCreateFailure` alarm, and
  the outputs for that ID are discarded.
- See `rules/site-devices` (a device with its own type and fragment, in a group of a new asset) and
  `rules/gateway-sensors` (a gateway and its child devices in one call) for complete examples,
  with tests using `expectedDeviceCreation`.

## Decoding binary payloads (codecs)

`msg.payload` is always a `Uint8Array`. How you turn it into usable data depends
on the format:

- **JSON / CSV / other text** — decode to a string first with
  `new TextDecoder().decode(msg.payload)`, then parse (`JSON.parse`, split on
  delimiters, etc.). No codec needed.
- **Binary formats** — use one of the four runtime-provided codecs below. Their
  full signatures are declared in `@c8y/dataprep-types`, so imports and method
  calls are type-checked by `npm run check` and autocomplete in the IDE.

Only these four codecs exist — do not assume any others. `atob`/`btoa` are **not**
available; use `Base64` instead.

### CBOR — `cbor2.js`

```typescript
import { decode } from 'cbor2.js';

const data = decode(msg.payload); // returns the decoded value
const temperature = data.temperature;
```

- `decode(payload: Uint8Array): any` — decode CBOR bytes.
- `encode(value: unknown): Uint8Array` — encode a value back to CBOR.
- On the decoded value use `.get(key)` **only for numeric keys**
  (e.g. `data.get(0)` — CBOR-encoded SenML uses numeric keys); otherwise use
  normal dot/bracket notation (`data.temperature`, `data['temperature']`).
- SenML in CBOR is an array of records with integer keys: -2 base name, -3 base
  time, -4 base unit, -5 base value, 0 name, 1 unit, 2 value, 3 string value, 4
  boolean value, 6 time. A base field applies to its own record and every later
  one until another record sets it. A record's full name is the base name followed
  by its name, its value is the base value plus its value, its unit is the base
  unit unless it has its own, and its time is the base time plus its time, in
  seconds. If that sum is below `2**28`, it is relative to now:
  `new Date(msg.time.getTime() + time * 1000)`.

### Protobuf — `protobufjs.js`

```typescript
import protobuf from 'protobufjs.js';

const schema = `syntax = "proto3"; message Reading { double temp = 1; }`;
const root = protobuf.parse(schema).root;
const Reading = root.lookupType('Reading');
const decoded = Reading.decode(msg.payload);
const obj = Reading.toObject(decoded); // { temp: ... }
```

- `protobuf.parse(source: string)` → `{ root, package }`. The schema string must
  be valid `.proto` syntax. Without a syntax line it is read as proto2, which
  rejects a field outside a `oneof` or `map` that has no `optional`, `required`
  or `repeated` label. If the schema you were given has no syntax line and such
  fields have no labels, start it with `syntax = "proto3";`. Leave a schema whose
  fields have labels as it is: proto3 rejects `required` fields and groups.
- Sparkplug B is Protobuf with a fixed proto2 schema. `Payload`: `timestamp` = 1,
  `metrics` = 2, `seq` = 3, `uuid` = 4, `body` = 5. `Metric`: `name` = 1, `alias` = 2,
  `timestamp` = 3, `datatype` = 4, `is_historical` = 5, `is_transient` = 6,
  `is_null` = 7, then the value fields, in `oneof value`: `int_value` = 10
  (uint32), `long_value` = 11 (uint64), `float_value` = 12, `double_value` = 13,
  `boolean_value` = 14, `string_value` = 15, `bytes_value` = 16.
- In Sparkplug B, a value field that wasn't sent reads as its default, such as 0,
  not `undefined`: read the value from the field that `metric.value` names, such
  as `'doubleValue'`.
- In Sparkplug B, a signed metric holds a negative value as its two's complement.
  Convert `metric.intValue` by `datatype`: `(v << 24) >> 24` for Int8 (1),
  `(v << 16) >> 16` for Int16 (2) and `v | 0` for Int32 (3). For Int64 (4), call
  `.toSigned().toNumber()` on `metric.longValue` in the decoded message, before
  any `toObject` call, since it decodes as a `Long`.
- `root.lookupType(name)` → a message type with `decode(payload)`, `encode(msg)`,
  and `toObject(decoded)`.
- protobufjs turns the schema's snake_case field names into camelCase
  properties, so read a field declared as `double_value` as `doubleValue`.

### Base64 — `Base64` global (no import)

```typescript
const bytes = Base64.decode('SGVsbG8=');     // Uint8Array
const str   = Base64.decodeStr('SGVsbG8=');  // "Hello"
```

- `decode(bstr: string): Uint8Array` / `encode(buffer: Uint8Array): string`.
- `decodeStr(bstr: string): string` / `encodeStr(str: string): string` — operate
  on plain strings rather than byte arrays.
- Capitalisation matters: it is `Base64`, not `base64`.

### OPC UA — `OPCUACodec` global (no import)

```typescript
const codec = new OPCUACodec();
const variant = codec.decode(msg.payload);
const value = variant.Value;
```

- `decode(payload)` / `encode(payload)` — for an OPC UA `Variant`.
- `decodeDataValue(payload)` / `encodeDataValue(payload)` — for a `DataValue`.
- Decoded objects have **capitalised** members and contain ONLY the members of
  the Variant/DataValue (e.g. `Value`, `StatusCode`, `SourceTimestamp`).

## `data-prep.yaml` schema (summary)

| Field | Type | Required | Notes |
|-------|------|----------|-------|
| `smartFunctionFile` | string | yes | The `.ts` file with `onMessage`, and `onDeviceCreate` if any (e.g. `smartFunction.ts`). |
| `input` | object | yes | `transport` (yes), `topicPattern` (yes — use `*` as wildcard, e.g. `sensors/*/temperature`; must not contain `**`; do not use MQTT `+`/`#`), `clientIDPattern` (optional — `*` as wildcard). |
| `description` | string | no | Human-readable description. |
| `tags` | string[] | no | Organisational tags. |
| `disabled` | boolean | no | Deploy as disabled (default `false`). |

Test files (`tests/<name>.yaml`): an `inputs` array (each item requires `payload`, `topic`,
`clientID`, `time` and `payloadFormat`), an
optional `expectedOutput` array, an optional `expectedDeviceCreation`, and an optional `outputFilter`.
`expectedOutput`, when present, has one element per input, and each element is itself
an array of the outputs expected for that input.

`outputFilter` is applied to the expected and actual outputs before they are compared, so
that values which change on every run, such as the current time, don't make a test fail.
Its `mode` is `exclude`, which removes the lines its `pattern` matches, or `include`, which
keeps only those lines. The `pattern` is a Javascript regular expression, used with no flags,
so it is case-sensitive. It is tested against each line of each output written as
pretty-printed JSON, one field per line, such as `    "time": "2025-06-15T10:30:00.000Z",`,
and matches anywhere in the line unless anchored with `^` or `$`. For example:

```yaml
outputFilter:
  mode: exclude
  pattern: '"time":'
```

`expectedDeviceCreation` (`objects` and `links`) is compared with what `onDeviceCreate`
would create for all the inputs. Devices and assets are matched by external ID,
and groups by `path` and `rootAsset`. The order of objects and links doesn't matter.

- Each link is `child` then `parent`. Name both by reference, not by position: a device by
  its external ID (`{type, externalId}`), an asset by `{externalAssetId: <id>}`, and a group
  parent by `{path, rootAsset}`, where `rootAsset` is `{externalAssetId: <id>}`.
- A parent can instead be its index in `objects`. Use a reference where there is one; an index
  can be clearer for a group with a long path.
- A test makes no requests. Each test starts as though no object `onDeviceCreate` returns
  exists yet, though it assumes that parents that it does not return, but names by an ID or a
  group path, already exist. `owner` isn't checked.
- An object that an earlier input created is listed once.
- `npm run test -- --update-expected` writes each test's `expectedOutput`, and `expectedDeviceCreation`
  for a rule with `onDeviceCreate`, from what it does; comments inside those sections are lost. Review the
  result rather than trusting it: it records what the rule does, not what it should do.

See `rules/site-devices/tests/sensors-at-site.yaml`.

`payloadFormat` only says how `payload` is written in the test file:

| `payloadFormat` | `payload` |
|-----------------|-----------|
| `json` | JSON text |
| `text` | Plain text |
| `base64` | Binary data, base64-encoded |
| `hexadecimal` | Binary data as hex digits (e.g. `"7b 22 61 22 7d"`) |

`base64` and `hexadecimal` payloads reach your rule as raw bytes in a `Uint8Array`, so the rule does not need to base64-decode `msg.payload` itself.

The authoritative schemas are `data-prep.schema.json` and `test-case.schema.json`
in `node_modules/@c8y/dataprep-types/schemas/`.

## npm scripts

| Command | What it does | Needs credentials |
|---------|--------------|-------------------|
| `npm run check` | TypeScript type-check (`tsc --noEmit`) | no |
| `npm run lint` | ESLint over `rules/` (restricted-runtime rules) | no |
| `npm run validate` | JSON Schema validation of all YAML files | no |
| `npm run create-rule -- <name>` | Scaffold a new rule folder | no |
| `npm run test [-- rules/<name>]` | Run platform tests via `/v1/run-tests` | yes |
| `npm run deploy [-- rules/<name>]` | Package + deploy via `PUT .../deployed` | yes |
| `npm run docs` | Generate the TypeScript API reference with TypeDoc | no |

## Credentials (for `test` / `deploy`)

Resolved token/session-first, basic auth only as fallback:
1. Host: `C8Y_HOST`, then `C8Y_BASEURL`, then `--host` CLI flag.
2. Authorization header: `C8Y_HEADER`, then `C8Y_HEADER_AUTHORIZATION`, then `--header`.
3. Basic fallback: only when both `C8Y_USER` and `C8Y_PASSWORD` are set.

This matches `c8ycli` session environment variables, so an existing `c8ycli`
session can be reused without re-entering credentials.

## Guidance for assistants

- Keep rule code inside the runtime constraints above — never suggest `fetch`,
  timers, or Node/browser APIs.
- Prefer typed imports from `@c8y/dataprep-types`.
- Keep the external IDs that existing code builds; build every other device
  external ID from `msg.clientID` (see [Device external IDs](#device-external-ids)).
- For binary payloads, use only the four codecs in
  [Decoding binary payloads](#decoding-binary-payloads-codecs) (`cbor2.js`,
  `protobufjs.js`, `Base64`, `OPCUACodec`) — never `atob`/`btoa` or invented codecs.
- When adding a rule, use `npm run create-rule -- <name>` rather than hand-creating
  folders, then edit the generated files.
- Always run `npm run check`, `npm run lint`, and `npm run validate` before
  proposing a change is complete.

@node_modules/@c8y/dataprep-types/index.d.ts