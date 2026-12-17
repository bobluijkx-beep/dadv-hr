import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // De bonnetjesscanner (app/bonnetjes/route.ts) leest dit bestand tijdens het draaien.
  outputFileTracingIncludes: {
    "/bonnetjes": ["./lib/bonnetjes/scanner.html"],
  },
};

export default nextConfig;
