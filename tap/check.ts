// Checks every message of a trace against the pinned ACP v1 schema.
// Usage: node tap/check.ts <trace>. The contract is in specs/01-wire.md.
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { readTrace, type TraceEntry } from "./trace.ts";
import { escapeControls, frames, isObject, type Frame, type Item } from "./frames.ts";

const SCHEMA = join(import.meta.dirname, "..", "vendor", "spec", "schema", "v1", "schema.json");
type Role = "Request" | "Response" | "Notification";

let loaded: ReturnType<typeof loadSchema> | undefined;

/** The schema marks each definition with x-method and x-side, the side that handles the method. */
function loadSchema() {
  const schema = JSON.parse(readFileSync(SCHEMA, "utf8"));
  // ajv applies a discriminator to objects only, and then skips oneOf: without a type,
  // a union such as ContentBlock would accept any string, number, null or array.
  for (const body of Object.values<any>(schema.$defs)) if (body.discriminator) body.type ??= "object";
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, discriminator: true, verbose: true });
  ajv.addSchema(schema, "acp");
  const methods = new Map<string, Partial<Record<Role, { def: string; side: string }>>>();
  for (const [def, body] of Object.entries<Record<string, string>>(schema.$defs)) {
    const method = body["x-method"];
    const role = /(Request|Response|Notification)$/.exec(def)?.[1] as Role | undefined;
    if (!method || !role) continue;
    methods.set(method, { ...methods.get(method), [role]: { def, side: body["x-side"] } });
  }
  /** Returns the reason the value does not match, or undefined. */
  const mismatch = (def: string, what: string, value: unknown): string | undefined => {
    const validate = ajv.getSchema(`acp#/$defs/${def}`)!;
    if (validate(value)) return undefined;
    return `${what} do${what.endsWith("s") ? "" : "es"} not match ${def}: ${reasons(what, validate.errors!)}`;
  };
  return { methods, mismatch };
}

/** A value from the trace, as short JSON. */
function show(value: unknown): string {
  const chars = [...(JSON.stringify(value) ?? "nothing")];
  return chars.length <= 40 ? chars.join("") : `${chars.slice(0, 39).join("")}…`;
}

const some = (texts: string[], most: number, separator: string) =>
  texts.slice(0, most).join(separator) + (texts.length > most ? `${separator}and ${texts.length - most} more` : "");

function reasons(what: string, errors: ErrorObject[]): string {
  const specific = errors.filter((error) => !["anyOf", "oneOf"].includes(error.keyword));
  // A union of constants fails once per constant: collect them into one list per place.
  const allowed = new Map<string, Set<string>>();
  for (const { keyword, instancePath, params } of specific) {
    if (keyword !== "enum" && keyword !== "const") continue;
    const values = keyword === "enum" ? (params.allowedValues as unknown[]) : [params.allowedValue];
    allowed.set(instancePath, new Set([...(allowed.get(instancePath) ?? []), ...values.map(show)]));
  }
  const texts = (specific.length ? specific : errors).map((error) => {
    const { tag, tagValue, additionalProperty } = error.params as Record<string, unknown>;
    const at = `${what}${error.instancePath}`;
    if (error.keyword === "discriminator") return `${at} has an unknown ${tag}: ${show(tagValue)}`;
    const values = allowed.get(error.instancePath);
    if (values && (error.keyword === "enum" || error.keyword === "const")) {
      return `${at} is ${show(error.data)}, allowed: ${some([...values], 6, ", ")}`;
    }
    const named = additionalProperty === undefined ? "" : ` (${show(additionalProperty)})`;
    return `${at} ${error.message}${named}`;
  });
  return some([...new Set(texts)], 3, "; ");
}

export function check(trace: TraceEntry[]) {
  const { methods, mismatch } = (loaded ??= loadSchema());
  const violations: string[] = [];
  const notes: string[] = [];
  const items = frames(trace);
  let messages = 0;

  function reason(frame: Frame): string | undefined {
    const { entry, kind, method, problem } = frame;
    if (entry.eol === false) return "cut off: the stream ended in the middle of this line";
    if (problem) return problem;
    const msg = frame.msg as Record<string, unknown>;
    if (kind === "response" || kind === "error") {
      if (!frame.matched) return `a reply to no open request (id ${JSON.stringify(frame.id)})`;
      if (kind === "error") return mismatch("Error", "error", msg.error);
      // No definition: an extension, or a request already reported as unknown.
      const def = methods.get(method!)?.Response?.def;
      return def ? mismatch(def, "result", msg.result) : undefined;
    }
    if (method!.startsWith("_")) {
      notes.push(`seq ${entry.seq}: extension method ${method}, not checked`);
      return undefined;
    }
    const known = methods.get(method!);
    if (!known) return `unknown method ${method}`;
    const role = kind === "request" ? "Request" : "Notification";
    const found = known[role];
    if (!found) return `${method} is not a ${role.toLowerCase()}`;
    const to = entry.dir === "c2a" ? "agent" : "client";
    if (found.side !== to && found.side !== "protocol") {
      return `wrong direction: ${method} is handled by the ${found.side}, but was sent to the ${to}`;
    }
    return mismatch(found.def, "params", msg.params ?? {});
  }

  const lines = items.filter((item: Item): item is Frame => "kind" in item && item.entry.dir !== "err");
  for (const frame of lines) {
    messages++;
    const why = reason(frame);
    const label = frame.method ? `${frame.method} ${frame.kind}: ` : "";
    if (why) violations.push(escapeControls(`seq ${frame.entry.seq}: ${label}${why}`));
  }
  for (const frame of lines) {
    if (frame.kind === "request" && !frame.matched) {
      notes.push(`seq ${frame.entry.seq}: ${frame.method} (id ${JSON.stringify(frame.id)}) left unanswered`);
    }
  }
  return { violations, notes: notes.map(escapeControls), messages };
}

function main(args: string[]): number {
  const [path] = args;
  if (args.length !== 1 || !path || path.startsWith("-")) {
    console.error("usage: node tap/check.ts <trace>");
    return 2;
  }
  let trace: TraceEntry[];
  try {
    trace = readTrace(path);
  } catch (error) {
    console.error(`check: ${escapeControls((error as Error).message)}`);
    return 2;
  }
  const { violations, notes, messages } = check(trace);
  for (const line of violations) console.log(line);
  for (const line of notes) console.log(`note: ${line}`);
  const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
  console.log([count(messages, "message"), count(violations.length, "violation"), count(notes.length, "note")].join(", "));
  return violations.length ? 1 : 0;
}

// Run only as a command, not when a test imports check().
if (process.argv[1] && realpathSync(process.argv[1]) === import.meta.filename) {
  process.stdout.on("error", (error: NodeJS.ErrnoException) => {
    if (error.code !== "EPIPE") throw error;
    process.exit();
  });
  process.exitCode = main(process.argv.slice(2));
}
