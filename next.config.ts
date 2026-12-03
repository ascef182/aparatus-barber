import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";
import { CSP } from "./lib/security-headers";

const withNextIntl = createNextIntlPlugin("./i18n/request.ts");

const isProduction = process.env.NODE_ENV === "production";

const nextConfig: NextConfig = {
  // Dev roda em lvh.me:3000 (não localhost) para cookies cross-subdomain
  // funcionarem — sem isso o Next bloqueia recursos de dev (HMR, chunks JS)
  // vindos de um host diferente do esperado (só efeito em dev, sem uso em
  // prod). Precisa também do wildcard de subdomínio: toda rota de tenant
  // ({slug}.lvh.me) serve os mesmos assets de dev, não só o domínio raiz —
  // sem isso a hidratação falha silenciosamente (chunks bloqueados com 403)
  // em qualquer página acessada via subdomínio de tenant.
  allowedDevOrigins: ["lvh.me", "*.lvh.me"],
  images: {
    remotePatterns: [
      {
        protocol: "https",
        hostname: "res.cloudinary.com",
      },
    ],
  },
  serverExternalPackages: ["@prisma/client", "prisma"],
  outputFileTracingIncludes: {
    "/api/**/*": ["./generated/prisma/**/*"],
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          ...(isProduction
            ? [
                {
                  key: "Strict-Transport-Security",
                  value: "max-age=63072000; includeSubDomains; preload",
                },
                { key: "Content-Security-Policy", value: CSP },
              ]
            : []),
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
