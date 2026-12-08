// Full local check: build, the four test suites, syntax of every src file and project rules.
// Run: node check.js
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const TESTS = ["helpers", "modals", "plugin", "board-view"];
const failures = [];

function run(label, args) {
  try {
    execFileSync(process.execPath, args, { cwd: ROOT, stdio: "pipe" });
    console.log(`ok    ${label}`);
  } catch (error) {
    failures.push(label);
    console.log(`FAIL  ${label}\n${String(error.stderr || error.stdout || error.message).trim()}\n`);
  }
}

function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return jsFiles(full);
    return entry.name.endsWith(".js") ? [full] : [];
  });
}

function forbid(label, files, pattern) {
  const hits = files.filter((file) => pattern.test(fs.readFileSync(file, "utf8")));
  if (hits.length) failures.push(label);
  console.log(hits.length ? `FAIL  ${label}: ${hits.map((f) => path.relative(ROOT, f)).join(", ")}` : `ok    ${label}`);
}

run("build", ["build.js"]);
TESTS.forEach((name) => run(`tests/${name}`, [`tests/${name}.test.js`]));

const srcFiles = jsFiles(path.join(ROOT, "src"));
const failuresBeforeSyntax = failures.length;
[...srcFiles, path.join(ROOT, "main.js")].forEach((file) => {
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (error) {
    failures.push(`syntax ${path.relative(ROOT, file)}`);
    console.log(`FAIL  syntax ${path.relative(ROOT, file)}\n${String(error.stderr).trim()}`);
  }
});
if (failures.length === failuresBeforeSyntax) console.log(`ok    syntax (${srcFiles.length} src files + main.js)`);

forbid("no fs/path/os in src", srcFiles, /require\(\s*["'](?:node:)?(?:fs|path|os)["']\s*\)/);
forbid("no !important, :has() or clip-path in styles.css", [path.join(ROOT, "styles.css")], /!important|:has\(|clip-path/);

if (failures.length) {
  console.log(`\n${failures.length} check(s) failed.`);
  process.exit(1);
}
console.log("\nAll checks passed.");
