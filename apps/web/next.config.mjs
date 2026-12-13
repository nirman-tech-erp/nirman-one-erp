/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  // hide the Next.js developer badge so the app looks finished in demos
  devIndicators: false,

  /**
   * Proxy the API through this server so the browser only ever talks to
   * one port. Two ports meant two Windows Firewall rules (3000 got
   * allowed, 4000 silently didn't) and cross-origin requests needing
   * CORS. With this, a phone hitting <pc-ip>:3000 works with no extra
   * setup, and the API stays reachable directly on :4000 for scripts.
   */
  async rewrites() {
    const target = (process.env.API_PROXY_TARGET ?? "http://localhost:4000")
      .trim()
      .replace(/\/+$/, "");
    return [{ source: "/api/:path*", destination: `${target}/api/:path*` }];
  },
};
