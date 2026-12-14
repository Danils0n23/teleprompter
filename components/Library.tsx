"use client";
import { useEffect, useRef, useState } from "react";
import { parse } from "@/lib/script";
import { uid, type TextItem } from "@/lib/storage";

type Props = {
  lib: TextItem[];
  curId: string;
  onClose: () => void;
  onChange: (lib: TextItem[]) => void;
  onUse: (id: string) => void;
};

export default function Library({ lib, curId, onClose, onChange, onUse }: Props) {
  const [editing, setEditing] = useState<TextItem | null>(null);
  const [msg, setMsg] = useState("");
  const [sure, setSure] = useState<string | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") editing ? setEditing(null) : onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editing, onClose]);

  const exportBackup = () => {
    try {
      const blob = new Blob([JSON.stringify({ teleprompter: 1, textos: lib }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "teleprompter-textos.json";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setMsg("Backup salvo na pasta de downloads.");
    } catch {
      setMsg("Não foi possível salvar o backup aqui.");
    }
  };
  const importBackup = (f: File) => {
    const r = new FileReader();
    r.onload = () => {
      try {
        const d = JSON.parse(String(r.result));
        const arr: TextItem[] = (d.textos ?? d).filter((x: TextItem) => x && typeof x.text === "string");
        if (!arr.length) throw 0;
        const add = arr
          .filter((x) => !lib.some((y) => y.title === x.title && y.text === x.text))
          .map((x) => ({ id: uid(), title: String(x.title || "Texto"), text: x.text }));
        onChange([...lib, ...add]);
        setMsg(`${add.length} texto(s) restaurado(s).`);
      } catch {
        setMsg("Arquivo de backup inválido.");
      }
    };
    r.readAsText(f, "utf-8");
  };

  return (
    <div className="ed" role="dialog" aria-modal="true" aria-label="Meus textos">
      {editing ? (
        <Form
          item={editing}
          isNew={!lib.some((x) => x.id === editing.id)}
          onCancel={() => setEditing(null)}
          onSave={(it) => {
            const exists = lib.some((x) => x.id === it.id);
            onChange(exists ? lib.map((x) => (x.id === it.id ? it : x)) : [it, ...lib]);
            onUse(it.id);
          }}
        />
      ) : (
        <div className="box">
          <div className="hd">
            <h2>Meus textos</h2>
            <button className="btn main" onClick={() => setEditing({ id: uid(), title: "", text: "" })}>
              + Novo texto
            </button>
            <button className="btn" onClick={onClose}>
              Fechar
            </button>
          </div>
          <p>Escolha qual texto vai aparecer no teleprompter, ou cadastre um novo. Tudo fica salvo neste navegador.</p>
          <div className="lib">
            {lib.map((it) => {
              const clean = it.text.replace(/\[[^\]]*\]\s*\|?[^\n]*\n/g, "").replace(/["“”]/g, "");
              const n = clean.split(/\s+/).filter(Boolean).length;
              return (
                <div key={it.id} className={`item${it.id === curId ? " cur" : ""}`}>
                  <h3>
                    {it.title}
                    {it.id === curId && <em>em uso</em>}
                  </h3>
                  <div className="acts">
                    <button className="btn main" onClick={() => onUse(it.id)}>
                      Usar
                    </button>
                    <button className="btn" onClick={() => setEditing(it)}>
                      Editar
                    </button>
                    <button
                      className="btn"
                      onClick={() => {
                        const i = lib.indexOf(it);
                        const copy = { id: uid(), title: it.title + " (cópia)", text: it.text };
                        onChange([...lib.slice(0, i + 1), copy, ...lib.slice(i + 1)]);
                      }}
                    >
                      Duplicar
                    </button>
                    <button
                      className={`btn del${sure === it.id ? " sure" : ""}`}
                      onClick={() => {
                        if (sure !== it.id) {
                          setSure(it.id);
                          setTimeout(() => setSure((s) => (s === it.id ? null : s)), 3000);
                          return;
                        }
                        const rest = lib.filter((x) => x.id !== it.id);
                        onChange(rest.length ? rest : [{ id: uid(), title: "Novo texto", text: "Escreva seu texto aqui." }]);
                        setSure(null);
                      }}
                    >
                      {sure === it.id ? "Confirmar?" : "Excluir"}
                    </button>
                  </div>
                  <div className="pv">
                    {n} palavras · {clean.slice(0, 160)}
                  </div>
                </div>
              );
            })}
          </div>
          <div className="row start">
            <button className="btn" onClick={exportBackup} title="Salva uma cópia de todos os textos num arquivo">
              Fazer backup
            </button>
            <label className="btn filebtn">
              Restaurar backup
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importBackup(f);
                  e.target.value = "";
                }}
              />
            </label>
            <span className="err">{msg}</span>
          </div>
        </div>
      )}
    </div>
  );
}

function Form({ item, isNew, onCancel, onSave }: { item: TextItem; isNew: boolean; onCancel: () => void; onSave: (it: TextItem) => void }) {
  const [title, setTitle] = useState(item.title);
  const [text, setText] = useState(item.text);
  const [err, setErr] = useState("");
  const first = useRef<HTMLInputElement>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => (isNew ? first.current : area.current)?.focus(), [isNew]);

  const save = () => {
    const t = text.trim();
    const p = parse(t);
    if (!t || !p.length) return setErr("Escreva ou cole o texto antes de salvar.");
    if (p.some((s, i) => s.b <= s.a || (i > 0 && s.a < p[i - 1].a)))
      return setErr("Confira os tempos: cada fim deve vir depois do início, em ordem.");
    onSave({ id: item.id, title: title.trim() || "Texto sem nome", text: t });
  };

  return (
    <div className="box">
      <h2>{isNew ? "Novo texto" : "Editar texto"}</h2>
      <label className="t">
        Nome do texto
        <input ref={first} type="text" value={title} maxLength={80} placeholder="Ex.: Vídeo do mercado" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label className="t">
        Texto
        <textarea
          ref={area}
          value={text}
          placeholder={"Cole ou digite o texto aqui.\n\nDeixe uma linha em branco entre as partes."}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      <p className="tip">Basta colar o texto. Deixe uma linha em branco para separar as partes.</p>
      <details className="tip">
        <summary>Avançado: marcar tempos para o modo por tempo</summary>
        <pre>{`[00:00 – 00:10] | Abertura
"Primeiro trecho do texto."

[00:10 – 00:25] | Desenvolvimento
"Segundo trecho."`}</pre>
      </details>
      <div className="row">
        <span className="err">{err}</span>
        <label className="btn filebtn">
          Abrir arquivo .txt
          <input
            type="file"
            accept=".txt,text/plain"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              const r = new FileReader();
              r.onload = () => {
                setText(String(r.result));
                if (!title.trim()) setTitle(f.name.replace(/\.[^.]+$/, ""));
              };
              r.readAsText(f, "utf-8");
              e.target.value = "";
            }}
          />
        </label>
        <button className="btn" onClick={onCancel}>
          Voltar
        </button>
        <button className="btn main" onClick={save}>
          Salvar e usar
        </button>
      </div>
    </div>
  );
}
