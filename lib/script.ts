// Roteiro: leitura do texto, tempos de cada palavra e alinhamento com a fala.

export type Section = { a: number; b: number; label: string; text: string };
export type Word = {
  i: number; // posição global
  text: string; // como aparece na tela
  n: string; // normalizada para comparar com a fala
  section: number;
  t: number; // instante (s) em que a palavra deve ser lida no modo por tempo
};

export const ORIGINAL = `[00:00 – 00:10] | Abertura
"Você já parou para pensar em como a tecnologia está transformando a maneira como vivemos, trabalhamos e nos relacionamos?"

[00:10 – 00:25] | Desenvolvimento
"Hoje, a tecnologia vai muito além de computadores e aplicativos. Estamos falando de inteligência artificial, automação, computação em nuvem e sistemas cada vez mais inteligentes."

[00:25 – 00:40] | Visão profissional
"Como desenvolvedor, vejo diariamente que escrever código é apenas uma parte do processo. O verdadeiro desafio é transformar problemas reais em soluções que gerem valor para pessoas e negócios."

[00:40 – 00:53] | Reflexão
"E com a inteligência artificial acelerando tudo, a nossa capacidade de aprender, questionar e nos adaptar se tornou ainda mais importante."

[00:53 – 01:00] | Encerramento
"O futuro não pertence apenas a quem domina a tecnologia, mas a quem sabe usá-la para transformar o mundo."`;

const toSec = (s: string) => {
  const [m, x] = s.split(":").map(Number);
  return m * 60 + x;
};
export const fmt = (t: number) => {
  t = Math.max(0, Math.floor(t));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const unquote = (s: string) => s.trim().replace(/^["“]|["”]$/g, "").trim();

export function parse(txt: string): Section[] {
  const re =
    /\[\s*(\d{1,2}:\d{2})\s*[–—-]\s*(\d{1,2}:\d{2})\s*\]\s*\|?\s*([^\n]*)\n([\s\S]*?)(?=\n\s*\[\s*\d{1,2}:\d{2}|$)/g;
  const out: Section[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(txt))) {
    const text = unquote(m[4]);
    if (text) out.push({ a: toSec(m[1]), b: toSec(m[2]), label: m[3].trim() || "Trecho", text });
  }
  if (out.length) return out;
  // Texto livre: um trecho por parágrafo, tempo estimado a 150 palavras/min
  const WPM = 150;
  let t = 0;
  return txt
    .split(/\n\s*\n/)
    .map(unquote)
    .filter(Boolean)
    .map((text, i) => {
      const d = Math.max(2, Math.round((text.split(/\s+/).length / WPM) * 60));
      const s = { a: t, b: t + d, label: `Parte ${i + 1}`, text };
      t += d;
      return s;
    });
}

export function norm(x: string) {
  return x
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

export function buildWords(sections: Section[]): Word[] {
  const words: Word[] = [];
  sections.forEach((s, si) => {
    const parts = s.text.split(/\s+/).filter(Boolean);
    parts.forEach((text, k) => {
      words.push({ i: words.length, text, n: norm(text), section: si, t: s.a + ((s.b - s.a) * k) / parts.length });
    });
  });
  return words;
}

/** Quantas palavras já deveriam ter sido lidas no instante t (modo por tempo). */
export function wordIndexAt(words: Word[], t: number) {
  let lo = 0,
    hi = words.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].t <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function lev(a: string, b: string) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  const d = Array.from({ length: b.length + 1 }, (_, k) => k);
  for (let i = 1; i <= a.length; i++) {
    let p = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, p + (a[i - 1] === b[j - 1] ? 0 : 1));
      p = t;
    }
  }
  return d[b.length];
}

/** Compara uma palavra ouvida com uma do roteiro, tolerando pequenas diferenças. */
export function sim(a: string, b: string) {
  if (!a || !b) return false;
  if (a === b) return true;
  // números ditos por extenso x algarismos, plural/singular, etc.
  const m = Math.min(a.length, b.length);
  if (m < 4) return false;
  if (a.startsWith(b) || b.startsWith(a)) return Math.abs(a.length - b.length) <= 2;
  return lev(a, b) <= (m >= 7 ? 2 : 1);
}

export const tokens = (txt: string) => txt.split(/\s+/).map(norm).filter(Boolean);

/**
 * Alinha, em ordem, as palavras de UMA frase reconhecida com o roteiro, a partir de `start`.
 * Devolve a posição logo após a última palavra do roteiro reconhecida (ou `start` se nenhuma).
 * Palavras curtas ("a", "e", "de") só contam se forem a próxima esperada, para não pular à frente.
 */
export function alignFrom(spoken: string[], words: Word[], start: number) {
  let j = start;
  let end = start;
  let misses = 0;
  for (const tok of spoken) {
    const win = tok.length <= 2 ? 1 : 5;
    let hit = -1;
    for (let k = j; k < Math.min(words.length, j + win); k++) {
      if (sim(tok, words[k].n)) {
        hit = k;
        break;
      }
    }
    if (hit >= 0) {
      j = hit + 1;
      end = j;
      misses = 0;
    } else if (++misses > 4) break; // perdeu o fio: deixa a ressincronização agir
  }
  return end;
}

/**
 * Ressincronização: procura onde as últimas palavras ditas aparecem no roteiro
 * (útil quando a pessoa pulou um trecho ou o reconhecimento errou várias palavras).
 */
export function resync(spoken: string[], words: Word[], pos: number) {
  const tail = spoken.slice(-5);
  if (tail.length < 3) return -1;
  let best = -1,
    bestScore = 0;
  for (let j = pos; j < Math.min(words.length, pos + 40); j++) {
    let sc = 0;
    for (let k = 0; k < tail.length && j - k >= 0; k++) if (sim(tail[tail.length - 1 - k], words[j - k].n)) sc++;
    const s = sc - (j - pos) * 0.02;
    if (sc >= 3 && s > bestScore) {
      bestScore = s;
      best = j;
    }
  }
  return best >= 0 ? best + 1 : -1;
}
