// Checks every message of a trace against the pinned ACP v1 schema.
// Usage: node tap/check.ts <trace>. The contract is in specs/01-wire.md.
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { Ajv2020, type ErrorObject } from "ajv/dist/2020.js";
import { readTrace, type TraceEntry } from "./trace.ts";
import { frames, isObject, type Frame, type Item } from "./frames.ts";

const SCHEMA = join(import.meta.dirname, "..", "vendor", "spec", "schema", "v1", "schema.json");
type Role = "Request" | "Response" | "Notification";

let loaded: ReturnType<typeof loadSchema> | undefined;

/** The schema marks each definition with x-method and x-side, the side that handles the method. */
function loadSchema() {
  const schema = JSON.parse(readFileSync(SCHEMA, "utf8"));
  const ajv = new Ajv2020({ strict: false, allErrors: true, validateFormats: false, discriminator: true });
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

function reasons(what: string, errors: ErrorObject[]): string {
  const specific = errors.filter((error) => !["anyOf", "oneOf"].includes(error.keyword));
  const texts = (specific.length ? specific : errors).map((error) => {
    const { tag, tagValue, additionalProperty } = error.params as Record<string, unknown>;
    if (error.keyword === "discriminator") {
      return `${what}${error.instancePath} has an unknown ${tag}: ${JSON.stringify(tagValue)}`;
    }
    const extra = additionalProperty;
    const named = extra === undefined ? "" : ` (${JSON.stringify(extra)})`;
    return `${what}${error.instancePath} ${error.message}${named}`;
  });
  const unique = [...new Set(texts)];
  return unique.slice(0, 3).join("; ") + (unique.length > 3 ? `; and ${unique.length - 3} more` : "");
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
    if (why) violations.push(`seq ${frame.entry.seq}: ${label}${why}`);
  }
  for (const frame of lines) {
    if (frame.kind === "request" && !frame.matched) {
      notes.push(`seq ${frame.entry.seq}: ${frame.method} (id ${JSON.stringify(frame.id)}) left unanswered`);
    }
  }
  return { violations, notes, messages };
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
    console.error(`check: ${(error as Error).message}`);
    return 2;
  }
  const { violations, notes, messages } = check(trace);
  // Text from the trace must not be able to control the terminal.
  const safe = (line: string) => line.replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, "?");
  for (const line of violations) console.log(safe(line));
  for (const line of notes) console.log(safe(`note: ${line}`));
  console.log(`${messages} messages, ${violations.length} violations, ${notes.length} notes`);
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
