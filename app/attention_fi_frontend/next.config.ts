import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The scoreboard was a page of its own before it became the home page.
  redirects: async () => [{ source: "/scoreboard", destination: "/", permanent: false }],
};

export default nextConfig;
