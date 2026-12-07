import os from "node:os";
import path from "node:path";
import type { NextConfig } from "next";

function getLocalIpv4Origins(): string[] {
  const hosts = new Set<string>([
    "localhost",
    "127.0.0.1",
    "ambulance.redignex.in",
  ]);
  const nets = os.networkInterfaces();
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === "IPv4" && !net.internal) {
        hosts.add(net.address);
      }
    }
  }
  return Array.from(hosts);
}

const nextConfig: NextConfig = {
  transpilePackages: ["@ambulance/shared"],
  allowedDevOrigins: getLocalIpv4Origins(),
  cacheComponents: true,
  partialPrefetching: true,
  ...(process.platform === "win32"
    ? {
        experimental: {
          turbopackPluginRuntimeStrategy: "forceWorkerThreads" as const,
        },
      }
    : {}),
  turbopack: {
    root: path.resolve(__dirname, "../.."),
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
