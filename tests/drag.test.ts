// Arrastar componentes respeitando os mates (puro).
import { test } from "node:test";
import assert from "node:assert/strict";
import { I3, eulerXYZ, poseMatrix, type SolverComponent, type SolverMate } from "../src/assembly/solver.ts";
import { applyDragPoses, basePoses, dragSolve, matToEulerXYZ, movedComponents, poseToPlacement } from "../src/assembly/drag.ts";
import type { DragSolverInput } from "../src/kernel/assembly.ts";
import type { AssemblyResponse } from "../src/kernel/protocol.ts";
import type { Vec3 } from "../src/doc/types.ts";

const near = (a: number, b: number, tol = 1e-5) => assert.ok(Math.abs(a - b) <= tol, `${a} ≉ ${b}`);
const nearV = (a: ArrayLike<number>, b: ArrayLike<number>, tol = 1e-5) => Array.from(a).forEach((x, i) => near(x, b[i], tol));

const face = (axis: 0 | 1 | 2, side: 0 | 1) => {
  const p: Vec3 = [5, 5, 5]; p[axis] = side * 10;
  const n: Vec3 = [0, 0, 0]; n[axis] = side ? 1 : -1;
  return { kind: "plane" as const, p, n };
};

// A fixo; B assente no topo de A (só o plano) → B desliza em X/Y mas não sai do plano
function stack(extra: SolverComponent[] = [], mates: SolverMate[] = []): DragSolverInput {
  return {
    components: [
      { id: "A", fixed: true, pose: { R: I3, t: [0, 0, 0] } },
      { id: "B", fixed: false, pose: { R: I3, t: [0, 0, 10] } },
      ...extra,
    ],
    mates: [{ id: "m1", kind: "coincident", a: "A", ga: face(2, 1), b: "B", gb: face(2, 0) }, ...mates],
    size: 10, failed: [],
  };
}

test("arrastar: componente assente num plano desliza no plano e não sai dele", () => {
  const s = stack();
  const p = dragSolve(s, basePoses(s), "B", [7, -3, 25])!;
  assert.ok(p);
  nearV(p.get("B")!.t, [7, -3, 10], 1e-4);
  nearV(p.get("A")!.t, [0, 0, 0]);
});

test("arrastar: passos incrementais acumulam", () => {
  const s = stack();
  let p = basePoses(s);
  for (let k = 0; k < 5; k++) p = dragSolve(s, p, "B", [2, 1, 0])!;
  nearV(p.get("B")!.t, [10, 5, 10], 1e-4);
});

test("arrastar: componente fixo ou inexistente não se mexe", () => {
  const s = stack();
  assert.equal(dragSolve(s, basePoses(s), "A", [1, 0, 0]), null);
  assert.equal(dragSolve(s, basePoses(s), "X", [1, 0, 0]), null);
});

test("arrastar: peça fixada (lock) a outra segue-a", () => {
  const s = stack(
    [{ id: "C", fixed: false, pose: { R: I3, t: [0, 0, 20] } }],
    [{ id: "l", kind: "lock", a: "B", ga: { kind: "point", p: [0, 0, 0] }, b: "C", gb: { kind: "point", p: [0, 0, 0] } }],
  );
  const p = dragSolve(s, basePoses(s), "B", [4, 6, 0])!;
  assert.ok(p);
  nearV(p.get("B")!.t, [4, 6, 10], 1e-4);
  nearV(p.get("C")!.t, [4, 6, 20], 1e-4);
  assert.deepEqual(movedComponents(basePoses(s), p).sort(), ["B", "C"]);
});

test("arrastar: mate já falhado é ignorado", () => {
  const s = stack();
  s.failed = ["m1"];
  const p = dragSolve(s, basePoses(s), "B", [1, 2, 3])!;
  nearV(p.get("B")!.t, [1, 2, 13], 1e-4);
});

test("arrastar: ângulos XYZ ida e volta", () => {
  for (const r of [[0, 0, 0], [8, -5, 12], [170, 30, -120], [-45, 89, 10]] as Vec3[]) {
    const back = matToEulerXYZ(eulerXYZ(r));
    nearV(eulerXYZ(back), eulerXYZ(r), 1e-9);
  }
  nearV(matToEulerXYZ(eulerXYZ([8, -5, 12])), [8, -5, 12], 1e-9);
  const pl = poseToPlacement({ R: eulerXYZ([0, 90, 0]), t: [1, 2, 3] });
  nearV(eulerXYZ(pl.r), eulerXYZ([0, 90, 0]), 1e-9);
  nearV(pl.t, [1, 2, 3]);
});

test("arrastar: as matrizes das instâncias seguem a pose nova", () => {
  const base = new Map([["B", { R: I3, t: [0, 0, 10] as Vec3 }]]);
  const now = new Map([["B", { R: eulerXYZ([0, 0, 90]), t: [5, 0, 10] as Vec3 }]]);
  // instância com um deslocamento próprio dentro de B (subconjunto)
  const local = poseMatrix({ R: I3, t: [1, 0, 10] });
  const r = { instances: [{ path: "B/p", top: "B", part: "p", name: "p", matrix: local }, { path: "A", top: "A", part: "a", name: "a", matrix: poseMatrix({ R: I3, t: [0, 0, 0] }) }] } as unknown as AssemblyResponse;
  const out = applyDragPoses(r, base, now);
  // ponto (1,0,0) local de B vai para R·(1,0,0)+(5,0,10) = (5,1,10); a instância tem origem em B+(1,0,0)
  nearV(out.instances[0].matrix.slice(12, 15), [5, 1, 10], 1e-9);
  assert.equal(out.instances[1], r.instances[1]);
  assert.equal(applyDragPoses(r, base, null), r);
});
