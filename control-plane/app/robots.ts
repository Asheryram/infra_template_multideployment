import type { MetadataRoute } from "next";
// The public page may be crawled (so reviewers and scanners can see what this site is); nothing behind sign-in.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", allow: ["/$", "/docs", "/init.sh"], disallow: ["/o/", "/admin", "/api/", "/dashboard", "/preview-auth", "/g/", "/guest", "/invite"] }] };
}
