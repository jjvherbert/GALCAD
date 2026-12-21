// Elementos ocultos na vista 3D. Só vale na sessão: não entra no ficheiro, no histórico nem no cálculo
// (para isso existe «Suprimir»). Cada entrada leva o documento, por isso mudar de aba não a apaga.

const key = (doc: string, id: string) => `${doc}/${id}`;

/** Ids ocultos no documento. */
export const hiddenIn = (hidden: string[], doc: string): string[] =>
  hidden.filter((k) => k.startsWith(`${doc}/`)).map((k) => k.slice(doc.length + 1));

export const hide = (hidden: string[], doc: string, ids: string[]): string[] => [...new Set([...hidden, ...ids.map((i) => key(doc, i))])];

/** Volta a mostrar os ids dados, ou tudo o que está oculto no documento. */
export const show = (hidden: string[], doc: string, ids?: string[]): string[] => {
  const back = ids && new Set(ids.map((i) => key(doc, i)));
  return hidden.filter((k) => (back ? !back.has(k) : !k.startsWith(`${doc}/`)));
};
