// Node before 25 has no Uint8Array.prototype.toBase64, which the mod's grid code uses (the engine has it).
// Preload for the offline harness: node -r ./b64-polyfill.cjs regress.mjs
Uint8Array.prototype.toBase64 ??= function () { return Buffer.from(this).toString('base64') }
