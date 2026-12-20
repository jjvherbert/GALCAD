// Candidatos do pop-up «Inserir componente» (M3): peças e subconjuntos do projeto, filtrados por nome.
import { containsAssembly, type CadProject } from "../doc/project.ts";

export interface InsertCandidate { kind: "part" | "assembly"; id: string; name: string }

// minúsculas e sem acentos: «suporte» encontra «Suporte», «eixo» encontra «Eixo»
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Peças e depois subconjuntos que se podem inserir na montagem `asmId`, cujo nome contém `q`.
 *  Exclui a própria montagem e as que a contêm (inseri-las criaria um ciclo). */
export function insertCandidates(project: CadProject, asmId: string, q: string): InsertCandidate[] {
  const f = fold(q.trim());
  const hit = (name: string) => !f || fold(name).includes(f);
  return [
    ...project.parts.filter((x) => hit(x.name)).map((x) => ({ kind: "part" as const, id: x.id, name: x.name })),
    ...project.assemblies.filter((x) => !containsAssembly(project, x.id, asmId) && hit(x.name)).map((x) => ({ kind: "assembly" as const, id: x.id, name: x.name })),
  ];
}
