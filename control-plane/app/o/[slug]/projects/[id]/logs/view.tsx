"use client";
import { useState } from "react";

/** The answer holds one section per container ("── api (Up 5 minutes)" then its lines). Each service gets its own tab,
 *  so a long backend log doesn't bury the frontend's. */
export function LogView({ output, initial }: { output: string; initial?: string }) {
  const parts = output.split(/^── /m).filter(Boolean).map((chunk) => {
    const nl = chunk.indexOf("\n");
    const head = nl < 0 ? chunk : chunk.slice(0, nl), body = nl < 0 ? "" : chunk.slice(nl + 1);
    const m = /^(\S+) \((.*)\)$/.exec(head.trim());
    return { name: m?.[1] ?? head.trim(), status: m?.[2] ?? "", body };
  });
  const [pick, setPick] = useState(parts.some((p) => p.name === initial) ? initial! : parts[0]?.name);
  if (parts.length < 2 || !output.startsWith("── ")) return <pre className="log">{output}</pre>;
  const shown = parts.find((p) => p.name === pick) ?? parts[0];
  return (<>
    <div className="env-pills" role="tablist" aria-label="Service">
      {parts.map((p) => (
        <button key={p.name} type="button" role="tab" aria-selected={p.name === shown.name} className={p.name === shown.name ? "on" : undefined}
          onClick={() => { setPick(p.name); history.replaceState(null, "", `?${new URLSearchParams({ ...Object.fromEntries(new URLSearchParams(location.search)), service: p.name })}`); }}>
          {p.name}</button>))}
    </div>
    <p className="row-sub">{shown.status}</p>
    <pre className="log">{shown.body || "(no output)"}</pre>
  </>);
}
