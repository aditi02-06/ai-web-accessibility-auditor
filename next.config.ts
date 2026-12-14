import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */

  reactCompiler: true,

  turbopack: {
    root: process.cwd(),
  },

  outputFileTracingRoot: process.cwd(),

  serverExternalPackages: ["playwright", "axe-core"],
};

export default nextConfig;