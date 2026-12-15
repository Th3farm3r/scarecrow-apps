import type { NextConfig } from "next";

const config: NextConfig = {
  // One folder with the server and only what it needs, for the Farmer to deploy.
  output: "standalone",
  poweredByHeader: false,
  // Images are served as they are: no resizing service, and no library for it.
  images: { unoptimized: true },
  transpilePackages: ["@scarecrow/ui"],
};

export default config;
