import type { ReactNode } from "react";
import "./globals.css";

export const metadata = { title: { default: "Shiplet", template: "%s · Shiplet" }, description: "A running app for every pull request, on your own server." };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#fafafa" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en"><body><main>{children}</main></body></html>);
}
