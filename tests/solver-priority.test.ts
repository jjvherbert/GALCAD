// Prioridade dos solvers lançados pelo agente local (tools/cad-runner-proc.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { constants, getPriority } from "node:os";
import { raisePriority } from "../tools/cad-runner-proc.ts";

test("raisePriority põe o solver acima do normal no Windows e não falha noutros sistemas", async () => {
  const p = spawn(process.execPath, ["-e", "setTimeout(() => {}, 5000)"]);
  try {
    raisePriority(p.pid);
    if (process.platform === "win32") assert.equal(getPriority(p.pid), constants.priority.PRIORITY_ABOVE_NORMAL);
    raisePriority(undefined);
  } finally {
    p.kill();
  }
});
