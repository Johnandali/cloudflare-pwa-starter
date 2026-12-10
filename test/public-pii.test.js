// Everything in the public asset directory is served with no login (the Access "PWA assets"
// bypass), so it must never contain personal info: no real email addresses, no phone numbers.
// Do owner/role checks on the server after JWT verification and return flags, not addresses.
// Placeholders on example domains (you@example.com) and GitHub noreply addresses are fine.
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public");
const TEXT_EXT = new Set([".html", ".js", ".mjs", ".css", ".json", ".webmanifest", ".svg", ".txt", ".xml"]);
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\d.])(?:\+?1[-. ]?)?\(?\d{3}\)?[-. ]\d{3}[-. ]\d{4}(?![\d.])/g;
const ALLOWED_EMAIL = /@(?:example\.(?:com|org|net)|users\.noreply\.github\.com)$/i;

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

test("public assets contain no email addresses or phone numbers", () => {
  const files = walk(publicDir).filter((file) => TEXT_EXT.has(extname(file).toLowerCase()));
  assert.ok(files.length > 0, "found no public text assets to scan");
  const problems = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const rel = file.slice(publicDir.length + 1);
    for (const email of source.match(EMAIL) ?? []) {
      if (!ALLOWED_EMAIL.test(email)) problems.push(`${rel}: email address ${email}`);
    }
    for (const phone of source.match(PHONE) ?? []) problems.push(`${rel}: phone number ${phone}`);
  }
  assert.deepEqual(problems, [], "personal info found in files that are served without login");
});
