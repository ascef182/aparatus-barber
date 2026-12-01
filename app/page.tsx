import { SiteNav } from "@/app/_components/marketing/site-nav";
import { Hero } from "@/app/_components/marketing/hero";
import { TrustStrip } from "@/app/_components/marketing/trust-strip";
import { HowItWorks } from "@/app/_components/marketing/how-it-works";
import { FeaturesSection } from "@/app/_components/marketing/features-section";
import { AudienceSection } from "@/app/_components/marketing/audience-section";
import { NoShowCalculator } from "@/app/_components/marketing/no-show-calculator";
import { PricingSection } from "@/app/_components/marketing/pricing-section";
import { FaqSection } from "@/app/_components/marketing/faq-section";
import { FinalCta } from "@/app/_components/marketing/final-cta";
import { SiteFooter } from "@/app/_components/marketing/site-footer";

/** Brilho de acento e anéis concêntricos do topo da página (decorativos).
 *  Só usa tokens do design system, então segue o acento e o tema escuro. */
const TOP_GLOW =
  "radial-gradient(70% 55% at 85% 0%, color-mix(in srgb, var(--fy-600) 26%, transparent), transparent 70%)," +
  "linear-gradient(180deg, color-mix(in srgb, var(--fy-soft) 90%, transparent), transparent)";
const RINGS =
  "repeating-radial-gradient(circle at 100% 0%, transparent 0 38px, color-mix(in srgb, var(--fy-400) 30%, transparent) 39px 40px)";

export default function PlatformHome() {
  return (
    <main className="bg-background text-foreground">
      {/* Largura total da tela. overflow-clip (e não hidden) recorta o brilho
          decorativo sem quebrar o position: sticky da navegação. */}
      <div>
        <div className="relative overflow-clip bg-card">
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-0 h-[900px]" style={{ background: TOP_GLOW }} />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 right-0 size-[640px] [mask-image:radial-gradient(circle_at_100%_0%,#000,transparent_70%)]"
            style={{ background: RINGS }}
          />
          <div className="relative">
            <SiteNav />
            <Hero />
            <TrustStrip />
            <HowItWorks />
            <FeaturesSection />
            <AudienceSection />
            <NoShowCalculator />
            <PricingSection />
            <FaqSection />
            <FinalCta />
          </div>
        </div>
      </div>
      <SiteFooter />
    </main>
  );
}
