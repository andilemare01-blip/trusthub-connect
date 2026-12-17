import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The owner's section is one static page that signs in with Supabase directly.
  async rewrites() { return [{ source: "/business", destination: "/business.html" }]; },
  // The Wisdom library is read from disk at runtime, so the serverless trace must ship it.
  outputFileTracingIncludes: {
    "/api/whatsapp/webhook": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    "/api/dev/whatsapp/send": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    "/api/benita/ask": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    "/api/business/benita": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    // James's nightly test talks to the real conversation engine, which reads the same library.
    "/api/cron/chief-of-staff": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    "/api/admin/command-centre": ["./docs/TRUSTHUB_WISDOM_CONVERSATION_LIBRARY.md"],
    // Open business datasets Benita imports (Overture Maps, CDLA-Permissive-2.0).
    "/api/cron/benita-import": ["./data/benita/*.json.gz"],
  },
};

export default nextConfig;
