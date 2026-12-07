"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

export function MainNav({ links }: { links: [string, string][] }) {
  const path = usePathname();
  // the longest matching link is the current one (so /o/x/projects/… keeps "Overview" lit)
  const current = links.map(([href]) => href).filter((h) => path === h || path.startsWith(h + "/")).sort((a, b) => b.length - a.length)[0];
  return (
    <nav className="main" aria-label="Organization">
      {links.map(([href, label]) => <Link key={href} href={href} className={href === current ? "on" : ""}>{label}</Link>)}
    </nav>);
}
