/** @type {import('next').NextConfig} */
const nextConfig = {
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  typescript: {
    ignoreBuildErrors: false,
  },
  images: { unoptimized: true },
  // GramJS (Telegram API клиента) подключается как обычный пакет Node, без сборки в бандл.
  serverExternalPackages: ['telegram'],
};

module.exports = nextConfig;
