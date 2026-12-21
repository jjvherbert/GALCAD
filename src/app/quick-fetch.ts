/**
 * Pedido curto ao agente local com um limite de tempo por tentativa: se uma expirar, tenta de novo com o
 * limite seguinte. Agente ausente → a ligação é recusada logo e não se espera nem se repete; agente
 * presente mas lento (CPU ocupado por uma malha ou outro cálculo) → a segunda tentativa dá-lhe tempo.
 */
export async function fetchWithRetry(input: string, init: RequestInit, limits: readonly number[], f: typeof fetch = fetch): Promise<Response> {
  for (let i = 0; ; i++) {
    const signal = AbortSignal.timeout(limits[i]);
    try {
      return await f(input, { ...init, signal });
    } catch (e) {
      if (!signal.aborted || i >= limits.length - 1) throw e;
    }
  }
}
