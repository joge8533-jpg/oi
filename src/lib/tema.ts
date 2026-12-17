import { useSyncExternalStore } from 'react';

export type Tema = 'light' | 'dark';

const CHAVE = 'vox-tema';
const ouvintes = new Set<() => void>();

function lerSalvo(): Tema {
  try {
    return localStorage.getItem(CHAVE) === 'dark' ? 'dark' : 'light';
  } catch {
    return 'light';
  }
}

let atual: Tema = lerSalvo();

export function aplicarTema(t: Tema = atual) {
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', t === 'dark');
  }
}

export function definirTema(t: Tema) {
  atual = t;
  try {
    localStorage.setItem(CHAVE, t);
  } catch {
    // Sem armazenamento: vale só nesta sessão
  }
  aplicarTema(t);
  ouvintes.forEach((f) => f());
}

export const alternarTema = () => definirTema(atual === 'dark' ? 'light' : 'dark');

export function useTema(): Tema {
  return useSyncExternalStore(
    (f) => {
      ouvintes.add(f);
      return () => ouvintes.delete(f);
    },
    () => atual,
  );
}
