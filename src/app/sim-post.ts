// Pós-processamento no volume do resultado FEM (secção, isosuperfície e caminho): descodifica a malha
// de volume uma vez por resultado e junta as camadas novas à vista desenhada no visualizador.
import type { ResultView } from "../sim/result.ts";
import { type PathLoc, type PostState, type VolMesh, type VolumePayload, applyPost, decodeVolume, locatePath, pathLayer } from "../sim/post-volume.ts";
import type { RunResult } from "./sim-client.ts";

const meshes = new WeakMap<VolumePayload, VolMesh>();

/** Malha de volume de um resultado (null: casca, modal, CFD ou resultado antigo sem volume). */
export function volumeOf(r: RunResult | null | undefined): VolMesh | null {
  const p = r?.fem?.volume;
  if (!p) return null;
  let m = meshes.get(p);
  if (!m) { m = decodeVolume(p); meshes.set(p, m); }
  return m;
}

let lastPath: { m: VolMesh; key: string; loc: PathLoc } | null = null;

/** Localização dos pontos do caminho na malha (guarda a última: o gráfico e a camada 3D partilham-na). */
export function pathOf(m: VolMesh, path: NonNullable<PostState["path"]>): PathLoc {
  const key = [...path.a, ...path.b, path.n].join(",");
  if (lastPath?.m === m && lastPath.key === key) return lastPath.loc;
  const loc = locatePath(m, path.a, path.b, path.n);
  lastPath = { m, key, loc };
  return loc;
}

let lastView: { r: RunResult; post: PostState; disp: number; out: ResultView } | null = null;

/** Vista a desenhar: a do resultado mais secção, isosuperfície e caminho, se pedidos.
 *  Guarda a última (o painel volta a desenhar a cada mudança do store; cortar a malha não é instantâneo). */
export function viewWithPost(r: RunResult | null | undefined, view: ResultView | null, sv: { disp: number; post?: PostState }): ResultView | null {
  const post = sv.post;
  if (!r || !view || !post) return view;
  if (lastView && lastView.r === r && lastView.post === post && lastView.disp === sv.disp) return lastView.out;
  const m = volumeOf(r);
  if (!m) return view;
  let out = applyPost(view, m, post, sv.disp);
  if (post.path) out = { ...out, layers: [...out.layers, pathLayer(m, pathOf(m, post.path), view)] };
  lastView = { r, post, disp: sv.disp, out };
  return out;
}
