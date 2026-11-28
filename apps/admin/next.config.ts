import type { NextConfig } from 'next';

const config: NextConfig = {
  transpilePackages: ['@gym/shared'],
  reactStrictMode: true,
};

export default config;
