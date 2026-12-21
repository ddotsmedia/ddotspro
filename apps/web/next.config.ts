import type { NextConfig } from "next";

const config: NextConfig = {
  async rewrites() {
    // One origin for the browser: /api goes to the Fastify API.
    return [{ source: "/api/:path*", destination: `${process.env.API_ORIGIN ?? "http://localhost:4000"}/:path*` }];
  },
};
export default config;
