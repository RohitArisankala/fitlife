import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@gym/shared'],
  reactStrictMode: true,
  // Plain static files (out/) so the console can be hosted on any static host, e.g. a Render Static Site.
  output: 'export',
  trailingSlash: true,
};

export default config;
