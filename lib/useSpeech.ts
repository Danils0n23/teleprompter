"use client";
// Reconhecimento de voz contínuo (Web Speech API do Chrome) que se religa sozinho.
import { useCallback, useEffect, useRef, useState } from "react";

type SR = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
};

export type MicState = { kind: "off" | "ok" | "warn" | "bad"; text: string };

/** Uma frase reconhecida. `key` é estável enquanto o Chrome vai refinando a mesma frase. */
export type Phrase = { key: string; text: string; final: boolean };

const ERRS: Record<string, string> = {
  network: "sem conexão com o serviço de voz",
  "audio-capture": "nenhum microfone encontrado",
  "not-allowed": "microfone bloqueado — clique no cadeado da barra de endereço e permita",
  "service-not-allowed": "serviço de voz bloqueado pelo navegador",
  "language-not-supported": "idioma não suportado",
};
const FATAL = new Set(["not-allowed", "service-not-allowed", "audio-capture"]);

export function useSpeech(enabled: boolean, onPhrase: (p: Phrase) => void, onFatal: () => void) {
  const [mic, setMic] = useState<MicState>({ kind: "off", text: "" });
  const cb = useRef(onPhrase);
  cb.current = onPhrase;
  const fatalCb = useRef(onFatal);
  fatalCb.current = onFatal;

  const rec = useRef<SR | null>(null);
  const active = useRef(false);
  const lastAttempt = useRef(0);
  const fails = useRef(0);
  const session = useRef(0);
  const want = useRef(enabled);
  want.current = enabled;

  const stop = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    active.current = false;
    if (!r) return;
    r.onresult = r.onerror = r.onend = r.onstart = null;
    try {
      r.abort();
    } catch {}
  }, []);

  const start = useCallback(() => {
    const Ctor = (window as unknown as { SpeechRecognition?: new () => SR; webkitSpeechRecognition?: new () => SR })
      .SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: new () => SR }).webkitSpeechRecognition;
    if (!Ctor) {
      setMic({ kind: "bad", text: "use o Google Chrome para comandos de voz" });
      return;
    }
    stop();
    lastAttempt.current = performance.now();
    const r = new Ctor();
    rec.current = r;
    const sid = ++session.current;
    r.lang = "pt-BR";
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => {
      active.current = true;
      setMic({ kind: "ok", text: "ouvindo…" });
    };
    r.onresult = (e) => {
      fails.current = 0;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const text = res[0].transcript.trim();
        if (!text) continue;
        setMic({ kind: "ok", text: "“" + text.split(/\s+/).slice(-5).join(" ") + "”" });
        cb.current({ key: `${sid}:${i}`, text, final: !!res.isFinal });
      }
    };
    r.onerror = (e) => {
      if (e.error === "no-speech" || e.error === "aborted") return;
      const msg = ERRS[e.error] ?? `erro: ${e.error}`;
      if (FATAL.has(e.error)) {
        stop();
        setMic({ kind: "bad", text: msg });
        fatalCb.current();
        return;
      }
      fails.current++;
      setMic({ kind: "warn", text: `${msg} — tentando de novo…` });
    };
    r.onend = () => {
      if (rec.current !== r) return;
      active.current = false;
      if (!want.current) return;
      setMic((m) => (m.kind === "bad" ? m : { kind: "warn", text: "reconectando…" }));
      setTimeout(() => {
        if (want.current && rec.current === r) start();
      }, Math.min(4000, 250 * (1 + fails.current)));
    };
    try {
      r.start();
    } catch {
      active.current = false;
      fails.current++;
      setTimeout(() => want.current && start(), 800);
    }
  }, [stop]);

  useEffect(() => {
    if (!enabled) {
      stop();
      setMic({ kind: "off", text: "" });
      return;
    }
    setMic({ kind: "warn", text: "ligando microfone…" });
    start();
    // vigia: se o reconhecimento morrer sem avisar, religa sozinho
    const watch = setInterval(() => {
      if (want.current && !active.current && performance.now() - lastAttempt.current > 5000) start();
    }, 2500);
    return () => {
      clearInterval(watch);
      stop();
    };
  }, [enabled, start, stop]);

  return mic;
}
