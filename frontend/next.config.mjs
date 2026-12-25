// The Vercel site has no backend, so it runs the built-in simulation unless an API is configured.
const demo = process.env.NEXT_PUBLIC_DEMO ?? (process.env.VERCEL && !process.env.NEXT_PUBLIC_API_URL ? "1" : "");

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  eslint: { ignoreDuringBuilds: true },
  env: { NEXT_PUBLIC_DEMO: demo },
};

export default nextConfig;
