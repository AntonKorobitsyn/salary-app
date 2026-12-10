import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Разрешает доступ к dev-серверу с внешних адресов (туннели Cloudflare, ngrok и т.д.).
  // В production-режиме (npm run start) эта настройка не нужна, но не мешает.
  allowedDevOrigins: [
    "localhost",
    "127.0.0.1",
    "*.trycloudflare.com",
    "*.ngrok-free.app",
    "*.ngrok.io",
    "*.loca.lt",
  ],
};

export default nextConfig;
