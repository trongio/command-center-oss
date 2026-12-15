import { expect, test } from "bun:test";
import { join } from "node:path";

// A hook after an early return, or inside a condition or loop, blanks the page with
// React #310 at runtime. oxlint's rules-of-hooks (.oxlintrc.json) catches it first.
test("every hook in the page follows the rules of hooks", () => {
  const root = join(import.meta.dir, "../..");
  const run = Bun.spawnSync([process.execPath, "node_modules/oxlint/bin/oxlint", "-c", ".oxlintrc.json", "--deny-warnings", "web/src"], { cwd: root });
  const out = run.stdout.toString() + run.stderr.toString();
  expect(out.trim() && run.exitCode !== 0 ? out : "").toBe("");
  expect(run.exitCode).toBe(0);
});
