// The teams' sign-in codes, made by the commissioner (src/accounts.js has the same in the app, for one team at a
// time). Each code is three words (src/words.js); only its SHA-256 goes to Cloudflare, and the codes themselves are
// written to discord-bot/.team-codes.txt on this computer (git ignores it) for you to send to each owner.
//
//   node discord-bot/codes.mjs              a code for every team that has none yet
//   node discord-bot/codes.mjs --team 4     a new code for team 4 (its old one stops working)
//   node discord-bot/codes.mjs --all        new codes for every team
//
// Needs `npx wrangler login` first; it writes the "codes:<league>" key of the ACCOUNTS store.
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { makeCode, normCode } from "./src/words.js";

const here = fileURLToPath(new URL(".", import.meta.url));
const snap = JSON.parse(readFileSync(join(here, "data", "snapshot.json"), "utf8"));
const league = String(snap.app.espn.league_id), key = "codes:" + league;
const teamArg = process.argv.indexOf("--team"), all = process.argv.includes("--all");
const only = teamArg > 0 ? Number(process.argv[teamArg + 1]) : null;
const wrangler = (...args) => execFileSync("npx", ["wrangler", ...args], { cwd: here, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const hash = (team, code) => createHash("sha256").update(league + ":" + team + ":" + normCode(code)).digest("hex");
const today = new Intl.DateTimeFormat("en-CA", { timeZone: snap.app.espn.tz || "America/New_York" }).format(new Date());

let codes = {};                                    // what's there now: a failed read must never pass for "none yet"
try { codes = JSON.parse(wrangler("kv", "key", "get", key, "--binding", "ACCOUNTS", "--remote", "--text").trim() || "{}"); }
catch (e) {
  const why = String(e.stderr || e.message);
  if (!/404: Not Found/.test(why)) throw new Error("Couldn't read the current codes, so nothing was changed:\n" + why.trim().split("\n").slice(-3).join("\n"));
}

const teams = snap.teams.filter((t) => (only ? t.id === only : all || !codes[t.id]));
if (only && !teams.length) throw new Error("No team " + only + " in the league");
const made = teams.map((t) => {
  const code = makeCode();
  codes[t.id] = { hash: hash(t.id, code), at: today };
  return [t, code];
});
if (!made.length) { console.log("Every team has a code already (use --team N or --all for new ones)."); process.exit(0); }

const dir = mkdtempSync(join(tmpdir(), "tc-codes-"));
try {
  writeFileSync(join(dir, "codes.json"), JSON.stringify(codes));
  wrangler("kv", "key", "put", key, "--path", join(dir, "codes.json"), "--binding", "ACCOUNTS", "--remote");
} finally { rmSync(dir, { recursive: true, force: true }); }

const file = join(here, ".team-codes.txt");
const kept = existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l && !l.startsWith("#") &&
  !made.some(([t]) => l.startsWith(t.id + "\t"))) : [];
const lines = [...kept, ...made.map(([t, code]) => t.id + "\t" + code + "\t" + t.name)].sort((a, b) => parseInt(a) - parseInt(b));
writeFileSync(file, "# team\tsign-in code\tname   (made " + today + "; send each owner theirs privately)\n" + lines.join("\n") + "\n", { mode: 0o600 });
console.log("New codes for: " + made.map(([t]) => t.name).join(", ") + ".\nThey're in " + file + " (only on this computer).");
