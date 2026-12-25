// Cores dos pares de contacto (C1c): mestre escuro, escravo claro, chave do 3D e paleta cíclica.
import { test } from "node:test";
import assert from "node:assert/strict";
import { contactSummary } from "../src/doc/contact.ts";
import { asmFaceKey, CONTACT_PALETTE, contactColors } from "../src/app/contact-colors.ts";

const pair = (k: number, master: string, slave: string, excluded = false) => ({ name: excluded ? "" : `T${k}`, master, slave, area: 1, gap: 0, curved: false, key: [master, slave].sort().join(" | "), ...(excluded ? { excluded } : {}) });

test("a chave do 3D troca só a última barra", () => {
  assert.equal(asmFaceKey("a/b/Face3"), "a/b|Face3");
  assert.equal(asmFaceKey("Face1"), "Face1");
});

test("mestre no tom escuro e escravo no claro, um tom por par", () => {
  const c = contactColors([pair(1, "A/F1", "B/F2"), pair(2, "B/F5", "C/F1")]);
  assert.equal(c.faces.get("A|F1"), CONTACT_PALETTE[0][0]);
  assert.equal(c.faces.get("B|F2"), CONTACT_PALETTE[0][1]);
  assert.equal(c.faces.get("B|F5"), CONTACT_PALETTE[1][0]);
  assert.equal(c.faces.get("C|F1"), CONTACT_PALETTE[1][1]);
  assert.deepEqual(c.legend.map((r) => r.name), ["T1", "T2"]);
  assert.equal(c.legend[1].masterColor, CONTACT_PALETTE[1][0]);
});

test("face em dois pares fica com a primeira cor; a paleta repete", () => {
  const ps = Array.from({ length: CONTACT_PALETTE.length + 1 }, (_, i) => pair(i + 1, `M/F${i}`, "S/F0"));
  const c = contactColors(ps, (n) => n);
  assert.equal(c.faces.get("S/F0"), CONTACT_PALETTE[0][1]);
  assert.equal(c.legend.at(-1)!.masterColor, CONTACT_PALETTE[0][0]);
});

test("sem pares não há cores", () => {
  const c = contactColors([]);
  assert.equal(c.faces.size, 0);
  assert.equal(c.legend.length, 0);
});

test("par excluído não tem cor nem linha na legenda; os outros mantêm a ordem da paleta", () => {
  const c = contactColors([pair(1, "A/F1", "B/F2"), pair(0, "B/F5", "C/F1", true), pair(2, "C/F3", "D/F1")]);
  assert.equal(c.faces.has("B|F5"), false);
  assert.equal(c.faces.has("C|F1"), false);
  assert.equal(c.faces.get("C|F3"), CONTACT_PALETTE[1][0]);
  assert.deepEqual(c.legend.map((r) => r.name), ["T1", "T2"]);
});

test("par sem propriedade (nome vazio, «sem ligação») não tem cor nem linha na legenda", () => {
  const c = contactColors([{ ...pair(1, "A/F1", "B/F2"), name: "" }, pair(2, "C/F3", "D/F1")]);
  assert.equal(c.faces.has("A|F1"), false);
  assert.equal(c.faces.get("C|F3"), CONTACT_PALETTE[0][0]);
  assert.deepEqual(c.legend.map((r) => r.name), ["T2"]);
});

test("resumo do contacto na árvore: propriedade por omissão e pares afinados", () => {
  assert.equal(contactSummary(undefined), "colado");
  assert.equal(contactSummary({ mode: "friction", mu: 0.15 }), "atrito μ = 0,15");
  assert.equal(contactSummary({ mode: "none" }), "sem ligação");
  const p = { id: "p1", name: "Aço-aço", kind: "contact" as const, normal: { kind: "linear" as const }, tangent: { kind: "frictionless" as const } };
  assert.equal(contactSummary({ mode: "friction", default: "p1", properties: [p] }), "Aço-aço");
  assert.equal(contactSummary({ mode: "bonded", pairs: { "a/f1 | b/f2": { swap: true } } }), "colado, 1 par afinado");
  assert.equal(contactSummary({ mode: "bonded", pairs: { x: { swap: true }, y: { adjust: false } } }), "colado, 2 pares afinados");
});
