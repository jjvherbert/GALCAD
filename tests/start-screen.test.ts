// Ecrã inicial (U7/B1): só aparece com o projeto em branco.
import { test } from "node:test";
import assert from "node:assert/strict";
import { newAssembly, newProject } from "../src/doc/project.ts";
import { isBlankProject } from "../src/app/start-screen.ts";

test("projeto novo está em branco", () => {
  assert.equal(isBlankProject(newProject()), true);
});

test("qualquer conteúdo tira-o de branco", () => {
  const withFeature = newProject();
  withFeature.parts[0].features.push({ id: "f1", type: "sketch" } as never);
  assert.equal(isBlankProject(withFeature), false);

  const withVar = newProject();
  withVar.parts[0].variables.push({ name: "L", expr: "10" } as never);
  assert.equal(isBlankProject(withVar), false);

  const withAsm = newProject();
  withAsm.assemblies.push(newAssembly(withAsm));
  assert.equal(isBlankProject(withAsm), false);

  const twoParts = newProject();
  twoParts.parts.push({ ...twoParts.parts[0], id: "p2" });
  assert.equal(isBlankProject(twoParts), false);
});
