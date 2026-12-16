import type { MetadataRoute } from "next";

// The address is set where the Barn runs, not when it is built.
export const dynamic = "force-dynamic";

/** The fixed pages only: the chain has more blocks than a sitemap should. */
export default function sitemap(): MetadataRoute.Sitemap {
  const site = process.env.BARN_URL ?? "http://localhost";
  return ["/", "/blocks", "/field", "/treasury", "/search"].map((path) => ({
    url: new URL(path, site).href,
  }));
}
