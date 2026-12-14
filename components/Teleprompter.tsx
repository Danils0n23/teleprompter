"use client";
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ORIGINAL, alignFrom, buildWords, fmt, parse, resync, tokens, wordIndexAt } from "@/lib/script";
import { useSpeech, type Phrase } from "@/lib/useSpeech";
import { store, uid, usePersisted, type TextItem } from "@/lib/storage";
import Library from "./Library";

const strip = (x: string) => x.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
type Cmd = { re: RegExp; name: string };
const COMMANDS: Cmd[] = [
  { re: /\b(re ?comec\w*|reinici\w*|do inicio|desde o inicio|de novo)\b/, name: "Recomeçar" },
  { re: /\b(pausa\w*|parar|pare|stop)\b/, name: "Pausar" },
  { re: /\b(continu\w*)\b/, name: "Continuar" },
  { re: /\b(voltar|volta)\b/, name: "Voltar" },
  { re: /\b(inicia\w*|comec\w*|gravar|play|start)\b/, name: "Iniciar" },
];

const DEFAULT_LIB: TextItem[] = [{ id: "exemplo", title: "Exemplo – Tecnologia", text: ORIGINAL }];

export default function Teleprompter() {
  // ---------- textos ----------
  const [lib, setLib] = useState<TextItem[]>(DEFAULT_LIB);
  const [curId, setCurId] = useState("exemplo");
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let l = store.get<TextItem[] | null>("lib", null);
    if (!Array.isArray(l) || !l.length) {
      l = [...DEFAULT_LIB];
      const old = store.get<string | null>("src", null);
      if (old && old.trim() && old !== ORIGINAL) l.unshift({ id: uid(), title: "Meu texto", text: old });
    }
    const c = store.get("cur", l[0].id);
    setLib(l);
    setCurId(l.some((x) => x.id === c) ? c : l[0].id);
    setReady(true);
  }, []);
  useEffect(() => {
    if (!ready) return;
    store.set("lib", lib);
    store.set("cur", curId);
  }, [lib, curId, ready]);
  const cur = lib.find((x) => x.id === curId) ?? lib[0];

  const sections = useMemo(() => {
    const s = parse(cur.text);
    return s.length ? s : parse(ORIGINAL);
  }, [cur.text]);
  const words = useMemo(() => buildWords(sections), [sections]);
  const total = useMemo(() => Math.max(...sections.map((s) => s.b)), [sections]);

  // ---------- preferências ----------
  const [fs, setFs] = usePersisted("fs", 56);
  const [gl, setGl] = usePersisted("gl", 38);
  const [rate, setRate] = usePersisted("rate", 1);
  const [mirror, setMirror] = usePersisted("mir", false);
  const [cd, setCd] = usePersisted("cd", true);
  const [follow, setFollow] = usePersisted("follow", true);
  const [voice, setVoice] = usePersisted("voice", false);

  // ---------- reprodução ----------
  const [pos, setPos] = useState(0); // próxima palavra a ser lida
  const posRef = useRef(0);
  posRef.current = pos;
  const [playing, setPlaying] = useState(false);
  const playingRef = useRef(false);
  playingRef.current = playing;
  const [count, setCount] = useState<number | null>(null);
  const [clock, setClock] = useState(0);
  const T = useRef(0);
  const [toastMsg, setToastMsg] = useState<{ text: string; k: number } | null>(null);
  const toast = (text: string) => setToastMsg({ text, k: Date.now() });
  useEffect(() => {
    if (!toastMsg) return;
    const t = setTimeout(() => setToastMsg(null), 1200);
    return () => clearTimeout(t);
  }, [toastMsg]);

  const done = pos >= words.length;

  const reset = useCallback(() => {
    setPlaying(false);
    setCount(null);
    T.current = 0;
    setClock(0);
    setPos(0);
    anchors.current.clear();
  }, []);
  useEffect(reset, [curId, cur.text, reset]);

  const start = useCallback(() => {
    if (playingRef.current || count !== null) return;
    if (follow && !voice) setVoice(true); // seguir a voz precisa do microfone
    if (posRef.current >= words.length) {
      setPos(0);
      T.current = 0;
    }
    const fromTop = posRef.current === 0 || posRef.current >= words.length;
    if (cd && fromTop) setCount(3);
    else setPlaying(true);
  }, [cd, count, words.length, follow, voice, setVoice]);
  const pause = useCallback(() => {
    setCount(null);
    setPlaying(false);
  }, []);
  const toggle = useCallback(() => (playingRef.current || count !== null ? pause() : start()), [count, pause, start]);

  useEffect(() => {
    if (count === null) return;
    if (count <= 0) {
      setCount(null);
      setPlaying(true);
      return;
    }
    const t = setTimeout(() => setCount((c) => (c === null ? null : c - 1)), 1000);
    return () => clearTimeout(t);
  }, [count]);

  // relógio; no modo por tempo ele também move o texto
  useEffect(() => {
    if (!playing) return;
    let raf = 0,
      last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      T.current += dt * (follow ? 1 : rate);
      setClock(Math.floor(T.current));
      if (!follow) {
        const idx = wordIndexAt(words, T.current);
        if (idx !== posRef.current) setPos(idx);
        if (T.current >= total + 0.5) {
          setPos(words.length);
          setPlaying(false);
          return;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, follow, rate, words, total]);

  const seekWord = useCallback(
    (i: number) => {
      const k = Math.max(0, Math.min(words.length, i));
      setPos(k);
      T.current = k < words.length ? words[k].t : total;
      setClock(Math.floor(T.current));
      anchors.current.clear();
    },
    [words, total]
  );

  // ---------- voz ----------
  const anchors = useRef(new Map<string, number>());
  const cmdDone = useRef(new Set<string>());
  const lastCmd = useRef({ name: "", at: -1e9 });

  const runCommand = useCallback(
    (name: string) => {
      if (name === "Recomeçar") {
        reset();
        setTimeout(() => (cd ? setCount(3) : setPlaying(true)), 0);
      } else if (name === "Pausar") pause();
      else if (name === "Voltar") seekWord(posRef.current - 8);
      else start(); // Iniciar / Continuar
    },
    [cd, pause, reset, seekWord, start]
  );

  const onPhrase = useCallback(
    (p: Phrase) => {
      // comandos: só nas últimas palavras da frase, uma vez por frase
      if (!cmdDone.current.has(p.key)) {
        const tail = strip(p.text).split(/\s+/).slice(-4).join(" ");
        const c = COMMANDS.find((c) => c.re.test(tail));
        if (c) {
          cmdDone.current.add(p.key);
          const now = performance.now();
          if (!(c.name === lastCmd.current.name && now - lastCmd.current.at < 1200)) {
            lastCmd.current = { name: c.name, at: now };
            toast(c.name);
            runCommand(c.name);
          }
          return;
        }
      }
      if (!follow || !playingRef.current) return;
      // acompanhar a leitura, palavra por palavra
      let anchor = anchors.current.get(p.key);
      if (anchor === undefined) {
        anchor = posRef.current;
        anchors.current.set(p.key, anchor);
      }
      const spoken = tokens(p.text);
      let next = alignFrom(spoken, words, anchor);
      if (next <= posRef.current) {
        const r = resync(spoken, words, posRef.current);
        if (r > 0) next = r;
      }
      if (next > posRef.current) setPos(next);
    },
    [follow, runCommand, words]
  );
  const mic = useSpeech(voice, onPhrase, () => setVoice(false));

  // ---------- medidas e rolagem ----------
  const stageRef = useRef<HTMLDivElement>(null);
  const rollRef = useRef<HTMLDivElement>(null);
  const wordEls = useRef<(HTMLSpanElement | null)[]>([]);
  const [lineOf, setLineOf] = useState<number[]>([]);
  const lineY = useRef<number[]>([]);
  const [measureKey, setMeasureKey] = useState(0);

  useLayoutEffect(() => {
    const lines: number[] = [];
    const lo: number[] = [];
    let lastTop = -1e9;
    wordEls.current.slice(0, words.length).forEach((el) => {
      const top = el ? el.offsetTop : lastTop;
      if (Math.abs(top - lastTop) > 4) {
        lines.push(top);
        lastTop = top;
      }
      lo.push(lines.length - 1);
    });
    lineY.current = lines;
    setLineOf(lo);
  }, [words, fs, measureKey]);

  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const ro = new ResizeObserver(() => setMeasureKey((k) => k + 1));
    ro.observe(st);
    document.fonts?.ready.then(() => setMeasureKey((k) => k + 1));
    return () => ro.disconnect();
  }, []);

  const curLine = lineOf.length ? lineOf[Math.min(pos, words.length - 1)] ?? 0 : 0;
  const targetY = useRef(0);
  targetY.current = lineY.current[curLine] ?? 0;
  const glRef = useRef(gl);
  glRef.current = gl;
  const mirrorRef = useRef(mirror);
  mirrorRef.current = mirror;

  useEffect(() => {
    let raf = 0;
    let y = targetY.current;
    const frame = () => {
      const st = stageRef.current,
        roll = rollRef.current;
      if (st && roll) {
        y += (targetY.current - y) * 0.14;
        if (Math.abs(targetY.current - y) < 0.4) y = targetY.current;
        const gy = (st.clientHeight * glRef.current) / 100;
        roll.style.transform = `translateY(${gy - y - 6}px)` + (mirrorRef.current ? " scaleX(-1)" : "");
        st.style.setProperty("--gy", gy + "px");
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  // ---------- teclado ----------
  const [libOpen, setLibOpen] = useState(false);
  const goLine = useCallback(
    (d: number) => {
      const target = curLine + d;
      if (target < 0) return seekWord(0);
      const i = lineOf.findIndex((l) => l === target);
      seekWord(i < 0 ? words.length : i);
    },
    [curLine, lineOf, seekWord, words.length]
  );
  const fullscreen = () => {
    try {
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    } catch {}
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (libOpen) return;
      const tag = (e.target as HTMLElement).tagName;
      if (tag === "TEXTAREA" || (tag === "INPUT" && (e.target as HTMLInputElement).type !== "range")) return;
      const k = e.key;
      if (k === " ") {
        e.preventDefault();
        toggle();
      } else if (k === "ArrowUp") {
        e.preventDefault();
        goLine(-1);
      } else if (k === "ArrowDown") {
        e.preventDefault();
        goLine(1);
      } else if (k === "ArrowLeft") setRate((r) => Math.max(0.5, Math.round((r - 0.05) * 20) / 20));
      else if (k === "ArrowRight") setRate((r) => Math.min(1.5, Math.round((r + 0.05) * 20) / 20));
      else if (k === "+" || k === "=") setFs((v) => Math.min(110, v + 4));
      else if (k === "-") setFs((v) => Math.max(28, v - 4));
      else if (k === "r" || k === "R") reset();
      else if (k === "m" || k === "M") setMirror((v) => !v);
      else if (k === "f" || k === "F") fullscreen();
      else if (k === "v" || k === "V") setVoice((v) => !v);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [goLine, libOpen, reset, setFs, setMirror, setRate, setVoice, toggle]);

  const setMode = (f: boolean) => {
    setFollow(f);
    reset();
    if (f && !voice) setVoice(true);
  };

  // ---------- render ----------
  const curSection = words[Math.min(pos, words.length - 1)]?.section ?? 0;
  const pct = words.length ? (pos / words.length) * 100 : 0;
  let wi = 0;

  return (
    <div className={`app${follow ? " follow" : ""}`}>
      <header className="top">
        <span className={`rec${playing ? " on" : ""}`} />
        <button className="curT" onClick={() => setLibOpen(true)} title="Trocar de texto">
          {cur.title}
        </button>
        <span className="sec">{sections[curSection]?.label}</span>
        {mic.kind !== "off" && <span className={`mic ${mic.kind}`}>🎙 {mic.text}</span>}
        <span className="clock">
          {fmt(clock)}
          {!follow && <small> / {fmt(total)}</small>}
          {follow && (
            <small>
              {" "}
              · {Math.min(pos, words.length)}/{words.length} palavras
            </small>
          )}
        </span>
      </header>
      <div
        className="bar"
        title="Clique para pular para um ponto"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          seekWord(Math.round(((e.clientX - r.left) / r.width) * words.length));
        }}
      >
        <div className="fill" style={{ width: pct + "%" }} />
        {sections.map((s, i) => {
          const first = words.findIndex((w) => w.section === i);
          return (
            <div key={i} className="tick" style={{ left: (first / words.length) * 100 + "%" }}>
              {s.label}
            </div>
          );
        })}
        <div className="head" style={{ left: pct + "%" }} />
      </div>

      <main
        className="stage"
        ref={stageRef}
        style={{ ["--fs" as string]: fs + "px" }}
        onClick={(e) => {
          const w = (e.target as HTMLElement).closest<HTMLElement>("[data-i]");
          if (w) seekWord(Number(w.dataset.i));
          else toggle();
        }}
        aria-label="Texto do teleprompter"
      >
        <div className="roll" ref={rollRef}>
          <div className="wrap">
            {sections.map((s, si) => (
              <div key={si} className={`blk${si < curSection ? " prev" : ""}`}>
                <span className="lbl">
                  {s.label}
                  {!follow && (
                    <i>
                      {fmt(s.a)} – {fmt(s.b)}
                    </i>
                  )}
                </span>
                <p>
                  {s.text
                    .split(/\s+/)
                    .filter(Boolean)
                    .map((t) => {
                      const i = wi++;
                      const line = lineOf[i] ?? 0;
                      const cls =
                        i < pos ? (line < curLine - 1 ? "w old" : line >= curLine ? "w said cur" : "w said") : i === pos ? "w next" : "w";
                      return (
                        <Fragment key={i}>
                          <span data-i={i} className={cls} ref={(el) => void (wordEls.current[i] = el)}>
                            {t}
                          </span>{" "}
                        </Fragment>
                      );
                    })}
                </p>
              </div>
            ))}
          </div>
        </div>
        <div className="fadeT" />
        <div className="fadeB" />
        <div className="guide" />
        {count !== null && count > 0 && <div className="count">{count}</div>}
        {toastMsg && (
          <div className="toast" key={toastMsg.k}>
            {toastMsg.text}
          </div>
        )}
        {done && <div className="done">Fim do texto — diga “recomeçar” ou aperte R</div>}
      </main>

      <footer className="ctl">
        <button className="btn main" onClick={toggle}>
          {playing || count !== null ? "❚❚ Pausar" : pos > 0 && !done ? "▶ Continuar" : "▶ Iniciar"}
        </button>
        <button className="btn" onClick={reset} title="Recomeçar (R)">
          ⟲ Recomeçar
        </button>
        <div className="seg" role="group" aria-label="Como o texto sobe">
          <button className="btn" aria-pressed={follow} onClick={() => setMode(true)} title="O texto acompanha a sua voz">
            Seguir voz
          </button>
          <button className="btn" aria-pressed={!follow} onClick={() => setMode(false)} title="O texto sobe pelos tempos do roteiro">
            Por tempo
          </button>
        </div>
        <button className="btn" aria-pressed={voice} onClick={() => setVoice(!voice)} title="Microfone e comandos de voz (V)">
          🎙 {voice ? "Voz ligada" : "Voz desligada"}
        </button>
        {!follow && (
          <label className="fld">
            Velocidade
            <input type="range" min={0.5} max={1.5} step={0.05} value={rate} onChange={(e) => setRate(+e.target.value)} />
            <output>{rate.toFixed(2).replace(".", ",")}×</output>
          </label>
        )}
        <label className="fld">
          Letra
          <input type="range" min={28} max={110} step={2} value={fs} onChange={(e) => setFs(+e.target.value)} />
          <output>{fs} px</output>
        </label>
        <label className="fld">
          Linha
          <input type="range" min={20} max={60} step={1} value={gl} onChange={(e) => setGl(+e.target.value)} />
          <output>{gl}%</output>
        </label>
        <button className="btn" aria-pressed={cd} onClick={() => setCd(!cd)} title="Contagem 3-2-1 antes de iniciar">
          3-2-1
        </button>
        <button className="btn" aria-pressed={mirror} onClick={() => setMirror(!mirror)} title="Espelhar (M)">
          Espelhar
        </button>
        <button className="btn" onClick={fullscreen} title="Tela cheia (F)">
          Tela cheia
        </button>
        <button className="btn" onClick={() => setLibOpen(true)}>
          📄 Meus textos
        </button>
        <span className="keys">
          <kbd>Espaço</kbd> play · <kbd>↑↓</kbd> linha · <kbd>+ −</kbd> letra · <kbd>V</kbd> voz
        </span>
      </footer>

      {libOpen && (
        <Library
          lib={lib}
          curId={curId}
          onClose={() => setLibOpen(false)}
          onChange={setLib}
          onUse={(id) => {
            setCurId(id);
            setLibOpen(false);
            toast("Texto carregado");
          }}
        />
      )}
    </div>
  );
}
