import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Self-contained production bundle: `.next/standalone` ships its own pruned
  // node_modules and a server.js entry, which is what the deploy target runs.
  output: "standalone",
  // The app is served behind a preview gateway that forwards foreign Host
  // headers; dev resources must not be blocked by the origin check.
  allowedDevOrigins: [
    "127.0.0.1",
    "localhost",
    "http://127.0.0.1:3000",
    "http://localhost:3000",
  ],
  // Keep the client bundle lean: no extra runtime deps beyond React.
  reactStrictMode: true,
  poweredByHeader: false,
  // The floating dev-tools badge overlaps the composer and footer; the
  // preview should show the product, not the framework chrome.
  devIndicators: false,
};

export default nextConfig;
