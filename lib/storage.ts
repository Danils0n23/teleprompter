"use client";
// Preferências e textos ficam no navegador (mesmas chaves da versão anterior, para não perder nada).
import { useEffect, useRef, useState } from "react";

export const store = {
  get<T>(k: string, d: T): T {
    try {
      const v = localStorage.getItem("tp_" + k);
      return v === null ? d : (JSON.parse(v) as T);
    } catch {
      return d;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem("tp_" + k, JSON.stringify(v));
    } catch {}
  },
};

/** Estado salvo no localStorage. Lê depois de montar, para não divergir da renderização do servidor. */
export function usePersisted<T>(key: string, initial: T) {
  const [v, setV] = useState<T>(initial);
  const loaded = useRef(false);
  useEffect(() => {
    setV(store.get(key, initial));
    loaded.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  useEffect(() => {
    if (loaded.current) store.set(key, v);
  }, [key, v]);
  return [v, setV] as const;
}

export type TextItem = { id: string; title: string; text: string };
export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
