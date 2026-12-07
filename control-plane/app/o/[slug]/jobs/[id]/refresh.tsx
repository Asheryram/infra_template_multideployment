"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/** Re-reads the page every 3 s while the job is still running. */
export function Refresh() {
  const router = useRouter();
  useEffect(() => {
    const t = setInterval(() => router.refresh(), 3000);
    return () => clearInterval(t);
  }, [router]);
  return <span className="kv">updating live…</span>;
}
