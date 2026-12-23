import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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