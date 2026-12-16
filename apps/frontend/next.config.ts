import type { NextConfig } from "next"

const nextConfig: NextConfig = {
  output: "standalone",
  transpilePackages: ["@campbridge/shared"],
  experimental: {
    // Local AI (llama/whisper) requests routinely exceed the rewrite
    // proxy's 30s default; raise it so the proxy is never the bottleneck
    // (client/backend timeouts still govern).
    proxyTimeout: 300_000,
  },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: `${process.env.BACKEND_URL ?? "http://localhost:4000"}/api/:path*`,
      },
    ]
  },
}

export default nextConfig
