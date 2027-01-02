import type { NextConfig } from "next";
import { parseAllowedDevHosts } from "./src/server/cors";

const allowedDevOrigins = parseAllowedDevHosts(process.env.ALLOWED_DEV_ORIGINS);

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: false,
  serverExternalPackages: ["better-auth", "@prisma/client"],
  devIndicators: { position: "bottom-right" },
  ...(allowedDevOrigins.length > 0 ? { allowedDevOrigins } : {}),
};

export default nextConfig;
