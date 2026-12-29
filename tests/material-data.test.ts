// C10f: toda a propriedade numérica da base tem fonte (exceto a dívida histórica listada).
import { test } from "node:test";
import assert from "node:assert/strict";
import { FIELD_SPECS } from "../src/doc/material-db.ts";
import { ALL_MATERIALS, LEGACY_UNSOURCED, SOURCED_MATERIALS, numericProps } from "../src/doc/material-data.ts";
import { recordShapeErrors } from "../src/app/material-schema.ts";

test("nenhuma propriedade numérica fica sem fonte (fora da dívida histórica)", () => {
  const missing: string[] = [];
  for (const m of ALL_MATERIALS) {
    if (LEGACY_UNSOURCED.has(m.id)) continue;
    for (const [k, v] of numericProps(m)) if (!v.source.trim()) missing.push(`${m.id}.${k}`);
  }
  assert.deepEqual(missing, []);
});

test("a dívida histórica é só dos 5 materiais antigos e não cresce", () => {
  assert.equal(LEGACY_UNSOURCED.size, 5);
  assert.ok([...LEGACY_UNSOURCED].every(id => ALL_MATERIALS.some(m => m.id === id)));
  assert.equal(new Set(ALL_MATERIALS.map(m => m.id)).size, ALL_MATERIALS.length);
});

test("materiais com fonte: forma válida, unidades canónicas, tipo e gama coerentes, lacunas declaradas", () => {
  for (const m of SOURCED_MATERIALS) {
    assert.deepEqual(recordShapeErrors(m), [], m.id);
    assert.ok(m.gaps, `${m.id}: gaps declarado (vazio se não há lacunas)`);
    for (const [k, v] of numericProps(m)) {
      assert.equal(v.unit, FIELD_SPECS.find(f => f.key === k)?.unit, `${m.id}.${k}`);
      assert.ok(v.kind, `${m.id}.${k}: falta mínimo normativo/típico`);
      if (v.range) assert.ok(v.value >= v.range[0] && v.value <= v.range[1], `${m.id}.${k}: nominal fora da gama`);
    }
    // campo opcional ausente tem de estar declarado em gaps
    for (const k of ["alpha", "k", "cp", "yield"]) {
      const has = numericProps(m).some(([key]) => key === k);
      if (!has) assert.ok(m.gaps!.some(g => g.startsWith(k)), `${m.id}: ${k} em falta sem «sem fonte»`);
    }
  }
});
