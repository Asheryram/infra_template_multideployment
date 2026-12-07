import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: "Previews for every pull request", description: "Deploy previews and environments to your own server." };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#fafafa" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en"><body><main>{children}</main></body></html>);
}
