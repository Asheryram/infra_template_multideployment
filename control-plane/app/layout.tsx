import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";

// Display: Chakra Petch (headings, the brand, navigation). Text: IBM Plex Sans. Addresses, code and logs: IBM Plex Mono.
// Bundled (SIL OFL, see fonts/LICENSE.md): builds never depend on a font server being reachable.
const display = localFont({ variable: "--font-display", display: "swap", src: [
  { path: "./fonts/chakra-petch-latin-500-normal.woff2", weight: "500" },
  { path: "./fonts/chakra-petch-latin-600-normal.woff2", weight: "600" },
  { path: "./fonts/chakra-petch-latin-700-normal.woff2", weight: "700" }] });
const sans = localFont({ variable: "--font-sans", display: "swap", src: [
  { path: "./fonts/ibm-plex-sans-latin-400-normal.woff2", weight: "400" },
  { path: "./fonts/ibm-plex-sans-latin-500-normal.woff2", weight: "500" },
  { path: "./fonts/ibm-plex-sans-latin-600-normal.woff2", weight: "600" }] });
const mono = localFont({ variable: "--font-mono", display: "swap", src: [
  { path: "./fonts/ibm-plex-mono-latin-400-normal.woff2", weight: "400" },
  { path: "./fonts/ibm-plex-mono-latin-500-normal.woff2", weight: "500" }] });

export const metadata = { title: { default: "Shiplet", template: "%s · Shiplet" }, description: "A running app for every pull request, on your own server." };
export const viewport = { width: "device-width", initialScale: 1, themeColor: "#08111f", colorScheme: "dark" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (<html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}><body><main>{children}</main></body></html>);
}
