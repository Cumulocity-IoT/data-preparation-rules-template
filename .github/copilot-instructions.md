# GitHub Copilot Instructions

The authoritative, tool-agnostic guidance for this repository lives in
[`AGENTS.md`](../AGENTS.md). Read it first and follow it.

Key reminders for Smart Function (`rules/**/smartFunction.ts`) code:

- The runtime is a **restricted Javascript sandbox** — not Node.js, not a browser.
  Do **not** use `fetch`, timers (`setTimeout`/`setInterval`), `process`, `Buffer`,
  `require`, `module`, `__dirname`, `__filename`, DOM/browser APIs, `eval`, or
  `new Function`.
- Available globals: ES2023 built-ins plus `console`, `TextDecoder`, `TextEncoder`,
  `atob`, `btoa`, `Base64`, `OPCUACodec`. For base64, use `Uint8Array.fromBase64()`
  and `toBase64()`.
- Importable codec modules: `cbor2.js` and `protobufjs.js`.
- Import types from `@c8y/dataprep-types`; export an `onMessage(msg, context)`
  returning an array of `CumulocityObject` / `DeviceMessage`, and optionally an
  `onDeviceCreate(msg, externalId, context)` returning the objects to create.
- Every device external ID must contain `msg.clientID` (e.g. `${msg.clientID}:${data.sensorId}`
  for an ID from the payload or topic), so a device can't send data as another by changing
  its payload or topic.
- Before finishing, ensure `npm run check`, `npm run lint`, and `npm run validate` pass.

See [`AGENTS.md`](../AGENTS.md) for the full schema, runtime details, and workflow.
