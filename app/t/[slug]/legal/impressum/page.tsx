import { permanentRedirect } from "next/navigation";

/** URL antiga (a página era um Impressum). Link salvo ou indexado continua funcionando: 308 para /legal/empresa. */
export default function LegacyTenantImpressumRedirect() {
  permanentRedirect("/legal/empresa");
}
