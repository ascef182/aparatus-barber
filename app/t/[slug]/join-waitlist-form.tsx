"use client";

import { useState } from "react";
import { useAction } from "next-safe-action/hooks";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { startOfDay, endOfDay } from "date-fns";
import { Button } from "@/app/_components/ui/button";
import { Input } from "@/app/_components/ui/input";
import { joinPublicWaitlist } from "@/app/_actions/join-public-waitlist";
import { joinCustomerWaitlist } from "@/app/_actions/join-customer-waitlist";

/**
 * Formulário "avise-me" no estado vazio de horários (service-item.tsx) —
 * entrada vale pro dia inteiro selecionado, qualquer profissional que
 * executa o serviço (staffId omitido). Convidado reusa nome/e-mail/
 * telefone já coletados na etapa de detalhes quando disponíveis, senão
 * pede de novo aqui — mesmos campos, sem duplicar validação (o schema de
 * contato é o mesmo do wizard de reserva, validado no server).
 */
export function JoinWaitlistForm({
  serviceId,
  date,
  customerName,
  guestName,
  guestEmail,
  guestPhone,
}: {
  serviceId: string;
  date: Date;
  customerName: string | null;
  guestName: string;
  guestEmail: string;
  guestPhone: string;
}) {
  const t = useTranslations("booking.waitlist");
  const [joined, setJoined] = useState(false);
  const [name, setName] = useState(guestName);
  const [email, setEmail] = useState(guestEmail);
  const [phone, setPhone] = useState(guestPhone);

  const publicJoin = useAction(joinPublicWaitlist, {
    onSuccess: () => setJoined(true),
    onError: ({ error }) => toast.error(error.serverError ?? t("joinError")),
  });
  const customerJoin = useAction(joinCustomerWaitlist, {
    onSuccess: () => setJoined(true),
    onError: ({ error }) => toast.error(error.serverError ?? t("joinError")),
  });

  const isPending = publicJoin.isPending || customerJoin.isPending;

  if (joined) {
    return <p className="px-5 text-center text-sm text-muted-foreground">{t("joined")}</p>;
  }

  function handleJoin() {
    const desiredFrom = startOfDay(date);
    const desiredUntil = endOfDay(date);
    if (customerName) {
      customerJoin.execute({ serviceId, desiredFrom, desiredUntil });
      return;
    }
    publicJoin.execute({
      serviceId,
      desiredFrom,
      desiredUntil,
      customer: { name, email, phone: phone || undefined },
    });
  }

  return (
    <div className="flex flex-col gap-3 px-5">
      <p className="text-center text-sm text-muted-foreground">{t("prompt")}</p>
      {!customerName && (
        <div className="grid gap-2">
          <Input placeholder="Nome" value={name} onChange={(e) => setName(e.target.value)} />
          <Input placeholder="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input placeholder="Telefone" value={phone} onChange={(e) => setPhone(e.target.value)} />
        </div>
      )}
      <Button type="button" variant="outline" className="rounded-full" disabled={isPending} onClick={handleJoin}>
        {isPending ? t("joining") : t("join")}
      </Button>
    </div>
  );
}
