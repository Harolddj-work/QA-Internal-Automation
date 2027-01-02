import fs from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

// Auto-load root monorepo .env files during local development without overriding explicit env vars.
if (typeof process.loadEnvFile === "function") {
  for (const candidate of [
    path.resolve(process.cwd(), "..", ".env.local"),
    path.resolve(process.cwd(), "..", ".env"),
  ]) {
    if (fs.existsSync(candidate)) {
      try {
        process.loadEnvFile(candidate);
      } catch {
        // Ignore unreadable optional env files
      }
    }
  }
}

const backendOrigin = (
  process.env.BACKEND_URL?.trim() || "http://localhost:4000"
).replace(/\/+$/, "");

const nextConfig: NextConfig = {
  // Reuse recent page segments during quick switches between workbench views.
  experimental: { staleTimes: { dynamic: 15, static: 30 } },
  reactStrictMode: true,
  devIndicators: false,
  transpilePackages: ["@qa/backend"],

  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${backendOrigin}/api/:path*`,
      },
    ];
  },

  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
      ".cjs": [".cts", ".cjs"],
    };

    return config;
  },
};

export default nextConfig;
