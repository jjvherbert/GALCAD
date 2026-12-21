// Arrasto da seta de profundidade da extrusão em edição: contas puras (sem three), testáveis à parte.
export type V3 = readonly [number, number, number];

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Parâmetro t do ponto da reta `lo + t·ld` mais próximo do raio `ro + s·rd` (o cursor). null quando o
 * raio é quase paralelo à reta (a seta aponta para o observador): aí o arrasto não tem significado.
 */
export function rayLineParam(ro: V3, rd: V3, lo: V3, ld: V3): number | null {
  const w: V3 = [lo[0] - ro[0], lo[1] - ro[1], lo[2] - ro[2]];
  const a = dot(ld, ld), b = dot(ld, rd), c = dot(rd, rd), d = dot(ld, w), e = dot(rd, w);
  const den = a * c - b * b;
  if (Math.abs(den) < 1e-6 * a * c) return null;
  return (b * e - c * d) / den;
}

/**
 * Profundidade nova depois de a ponta andar de t0 para t ao longo da seta. Na simétrica a ponta está
 * a meio da profundidade, por isso conta a dobrar. Arredonda ao milímetro e nunca desce de 1 mm.
 */
export function dragDepth(depth0: number, t0: number, t: number, mid: boolean): number {
  return Math.max(1, Math.round(depth0 + (t - t0) * (mid ? 2 : 1)));
}
