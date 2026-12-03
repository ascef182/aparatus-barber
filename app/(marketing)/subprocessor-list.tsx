import { SUBPROCESSORS } from "@/lib/legal/data-processing";

/** Lista de subprocessadores, no mesmo texto para o DPA e a Política de Privacidade. */
export function SubprocessorList({ locale, withDetails = true }: { locale: "pt" | "en"; withDetails?: boolean }) {
  const labels = locale === "pt"
    ? { data: "Dados", where: "Local", abroad: "Fora do Brasil" }
    : { data: "Data", where: "Location", abroad: "Outside Brazil" };
  return (
    <ul>
      {SUBPROCESSORS.map((s) => (
        <li key={s.id} data-subprocessor={s.id}>
          <strong>{s.name}</strong>: {s.purpose[locale]}
          {withDetails && (
            <>
              {" "}
              {labels.data}: {s.data[locale]} {labels.where}: {s.location[locale]}
              {s.transferAbroad ? ` (${labels.abroad})` : ""}
            </>
          )}
        </li>
      ))}
    </ul>
  );
}
