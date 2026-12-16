import type { NextConfig } from "next";

const config: NextConfig = {
  // One folder with the server and only what it needs, for the Farmer to deploy.
  output: "standalone",
  poweredByHeader: false,
  // Images are served as they are: no resizing service, and no library for it.
  images: { unoptimized: true },
  transpilePackages: ["@scarecrow/ui"],
  // The content policy is in proxy.ts: it is different for each answer.
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), geolocation=(), microphone=(), payment=(), usb=()",
        },
      ],
    },
  ],
};

export default config;
