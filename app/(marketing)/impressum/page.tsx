import { permanentRedirect } from "next/navigation";

/** URL antiga (a página era um Impressum alemão). Link salvo ou indexado continua funcionando: 308 para /empresa. */
export default function LegacyImpressumRedirect() {
  permanentRedirect("/empresa");
}
