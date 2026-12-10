import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

function shortCommit() {
  try {
    return (
      execSync("git rev-parse --short HEAD", { cwd: root, stdio: ["ignore", "pipe", "ignore"] })
        .toString()
        .trim() || "dev"
    );
  } catch {
    return "dev";
  }
}

function etDate(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value || "";
  return `${get("month")} ${get("day")}, ${get("year")}, ${get("hour")}:${get("minute")} ${get("dayPeriod")} ET`;
}

const commit = shortCommit();
const date = etDate();
const source = `export const APP_VERSION = { commit: ${JSON.stringify(commit)}, date: ${JSON.stringify(date)} };\n`;
writeFileSync(join(root, "public", "version.js"), source);
console.log(`Stamped ${commit} · ${date}`);
