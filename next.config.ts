import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // RiskScope serves live polling data from API routes; disable the new
  // cache-components defaults so route handlers stay request-time dynamic.
  cacheComponents: false,
  partialPrefetching: false,
  // Self-contained server output for deployment (traces its own node_modules).
  output: "standalone",
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
