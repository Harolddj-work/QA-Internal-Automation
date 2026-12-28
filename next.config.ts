import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Reuse recent page segments during quick switches between workbench views.
  experimental: { staleTimes: { dynamic: 15, static: 30 } },
  reactStrictMode: true,
  devIndicators: false,

  serverExternalPackages: [
    "playwright",
    "playwright-core",
    "@sparticuz/chromium",
    "exceljs",
    "nodemailer",
    "imapflow",
    "mailparser"
  ],

  outputFileTracingIncludes: {
    "/api/automation": [
      "./node_modules/@sparticuz/chromium/bin/**/*",
      "./apps/worker/node_modules/@sparticuz/chromium/bin/**/*"
    ]
  },

  webpack: (config) => {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
      ".mjs": [".mts", ".mjs"],
      ".cjs": [".cts", ".cjs"]
    };

    return config;
  }
};

export default nextConfig;