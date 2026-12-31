import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { createRequire } from "node:module";
import { parse } from "yaml";
// Inspect SAM output, rather than assuming the source Handler survives packaging.
const templatePath = resolve(process.argv[2] ?? ".aws-sam/build/template.yaml");
const properties = parse(readFileSync(templatePath, "utf8")).Resources.Receiver
  .Properties;
const handler = properties.Handler as string;
const separator = handler.lastIndexOf(".");
assert.ok(separator > 0);
const modulePath = resolve(
  dirname(templatePath),
  properties.CodeUri,
  handler.slice(0, separator) + ".js",
);
const requireModule = createRequire(templatePath);
const packaged = requireModule(modulePath);
assert.equal(typeof packaged[handler.slice(separator + 1)], "function");
console.log(
  "SAM packaged Handler resolves to an exported function; no invocation or cloud calls.",
);
