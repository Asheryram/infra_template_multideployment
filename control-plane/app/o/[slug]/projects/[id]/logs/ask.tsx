"use client";
import { startTransition, useActionState, useEffect, useRef, useState } from "react";
import { askLogs } from "../../../actions";

/** Asks the server for the latest lines; asks once by itself when the page opens with nothing recent. */
export function AskLogs({ org, project, env, auto, lines }: { org: string; project: string; env: string; auto: boolean; lines: number }) {
  const [r, action, pending] = useActionState(askLogs, null);
  const [n, setN] = useState(String(lines));
  const asked = useRef(false);
  function ask() {
    const f = new FormData();
    f.set("org", org); f.set("project", project); f.set("env", env); f.set("lines", n);
    startTransition(() => action(f));
  }
  useEffect(() => {
    if (auto && !asked.current) { asked.current = true; ask(); }
  });
  return (<>
    <form className="row" onSubmit={(e) => { e.preventDefault(); ask(); }}>
      <label>Lines per container<select value={n} onChange={(e) => setN(e.target.value)}>
        <option value="100">100</option><option value="300">300</option><option value="1000">1000</option></select></label>
      <button disabled={pending}>{pending ? "Asking…" : "Get the latest"}</button>
    </form>
    {r?.error && <p className="error" role="alert">{r.error}</p>}
  </>);
}
