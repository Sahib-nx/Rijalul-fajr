import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";
const rawCloudinaryCloudName =
  process.env.NEXT_PUBLIC_CLOUDINARY_CLOUD_NAME ??
  process.env.CLOUDINARY_CLOUD_NAME;
const cloudinaryCloudName =
  rawCloudinaryCloudName && /^[a-z0-9_-]+$/i.test(rawCloudinaryCloudName.trim())
    ? rawCloudinaryCloudName.trim()
    : undefined;

const imgSrcSources = [
  "'self'",
  "blob:",
  "data:",
  "https://*.supabase.co",
  "https://*.supabase.in",
  ...(cloudinaryCloudName
    ? [`https://res.cloudinary.com/${cloudinaryCloudName}/`]
    : []),
].join(" ");

const connectSrcSources = [
  "'self'",
  "https://*.supabase.co",
  "wss://*.supabase.co",
  "https://*.supabase.in",
  "wss://*.supabase.in",
  ...(cloudinaryCloudName
    ? [`https://api.cloudinary.com/v1_1/${cloudinaryCloudName}/`]
    : []),
].join(" ");

const contentSecurityPolicy = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  `img-src ${imgSrcSources}`,
  "font-src 'self' data:",
  `connect-src ${connectSrcSources}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
]
  .join("; ")
  .trim();

const nextConfig: NextConfig = {
  experimental: {
    optimizePackageImports: ["lucide-react"],
  },
  serverExternalPackages: ["cloudinary", "nodemailer"],
  images: {
    formats: ["image/avif", "image/webp"],
    minimumCacheTTL: 3600,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "**.supabase.co",
      },
      {
        protocol: "https",
        hostname: "**.supabase.in",
      },
      ...(cloudinaryCloudName
        ? [
            {
              protocol: "https" as const,
              hostname: "res.cloudinary.com",
              pathname: `/${cloudinaryCloudName}/**`,
            },
          ]
        : []),
    ],
  },
  async redirects() {
    return [
      {
        source: "/favicon.ico",
        destination: "/images/rijal-al-fajr-logo.png",
        permanent: false,
      },
    ];
  },
  async headers() {
    return [
      {
        source: "/images/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=604800, stale-while-revalidate=86400",
          },
        ],
      },
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: contentSecurityPolicy },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
    ];
  },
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
