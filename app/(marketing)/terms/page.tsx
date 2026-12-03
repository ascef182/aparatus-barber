import { getLocale } from "next-intl/server";
import { GUARANTEE_DAYS, GUARANTEE_ENABLED } from "@/lib/marketing/offer";
import { DPA_VERSION, DPO_EMAIL } from "@/lib/legal/data-processing";
import { LegalPage } from "../legal-page";

/**
 * Termos de Serviço em português e inglês (o app só funciona nesses dois
 * idiomas). A cláusula de proteção de dados remete ao Acordo de Tratamento de
 * Dados Pessoais (/dpa), que traz o detalhe da LGPD.
 * RASCUNHO TÉCNICO: revisar com advogado (docs/legal/revisao-lgpd-pendente.md).
 */
export default async function TermsPage() {
  const locale = (await getLocale()) === "en" ? "en" : "pt";

  if (locale === "en") {
    return (
      <LegalPage title="Terms of Service">
        <p>Last updated: 2026-11-27.</p>
        <section>
          <h2>1. Service description</h2>
          <p>
            Bladiq is a software-as-a-service booking platform for local businesses (&ldquo;tenants&rdquo;). By
            subscribing to a plan (Starter, Growth, or Pro), a tenant can manage services, staff, and online
            bookings on their own subdomain.
          </p>
        </section>
        <section>
          <h2>2. Subscriptions and billing</h2>
          <p>
            Subscriptions include a 7-day free trial and renew monthly through Stripe. You can change or cancel
            your plan at any time from the Customer Portal. Fees already charged are non-refundable, except where
            the law requires otherwise.
          </p>
          {/* PENDENTE DE REVISÃO JURÍDICA: só publicado quando GUARANTEE_ENABLED for ligado. */}
          {GUARANTEE_ENABLED && (
            <p>
              Protected Chair Guarantee: if, within the first {GUARANTEE_DAYS} days of a paid plan, with the booking
              link published and deposits enabled on at least one service, the tenant receives no online booking
              with a paid deposit, Bladiq refunds that month&rsquo;s fee on request and offers a new assisted setup.
              The guarantee applies once per tenant.
            </p>
          )}
        </section>
        <section>
          <h2>3. Tenant responsibilities</h2>
          <p>
            Tenants are responsible for the accuracy of their service listings, pricing, and staff information, and
            for complying with the consumer-protection and data-protection laws that apply to their business,
            including keeping their company details (legal name, CNPJ, address and contact) up to date in their
            settings.
          </p>
        </section>
        <section>
          <h2>4. Acceptable use</h2>
          <p>
            You may not use the platform to create fraudulent bookings, abuse the public booking API, or attempt to
            bypass rate limiting or tenant isolation.
          </p>
        </section>
        <section>
          <h2>5. Personal data protection (LGPD)</h2>
          <p>
            For the data of a tenant&apos;s end customers, the tenant is the controller and Bladiq is the operator,
            under Brazilian Law No. 13.709/2018 (LGPD). That relationship is governed by the{" "}
            <a href="/dpa">Personal Data Processing Agreement (DPA)</a>, version {DPA_VERSION}, which the tenant accepts at
            signup and which is part of these Terms. For the tenant&apos;s own account data, Bladiq is the controller,
            as described in the <a href="/privacy">Privacy Policy</a>.
          </p>
          <p>
            The tenant must not record sensitive personal data (for example health data) on the platform, and is
            responsible for having a legal basis for the data it enters and for informing its customers. Data subject
            requests and security incidents are handled as set out in the DPA. Contact of the Data Protection
            Officer: {DPO_EMAIL}.
          </p>
        </section>
        <section>
          <h2>6. Liability</h2>
          <p>
            The service is provided &ldquo;as is.&rdquo; To the extent permitted by law, Bladiq is not liable for
            indirect or consequential damages arising from use of the platform. This does not limit liability that
            the LGPD or consumer law does not allow to be limited.
          </p>
        </section>
        <section>
          <h2>7. Termination</h2>
          <p>
            Either party may terminate the subscription at any time. After termination, personal data is deleted or
            anonymized as set out in clause 11 of the DPA; booking and payment records are kept without direct
            identification for the period required by applicable law.
          </p>
        </section>
      </LegalPage>
    );
  }

  return (
    <LegalPage title="Termos de Serviço">
      <p>Última atualização: 27.11.2026.</p>
      <section>
        <h2>1. Descrição do serviço</h2>
        <p>
          A Bladiq é uma plataforma de agendamento como serviço (SaaS) para negócios locais
          (&ldquo;tenants&rdquo;). Ao assinar um plano (Starter, Growth ou Pro), o tenant pode gerenciar
          serviços, equipe e agendamentos online no seu próprio subdomínio.
        </p>
      </section>
      <section>
        <h2>2. Assinaturas e cobrança</h2>
        <p>
          As assinaturas incluem um período de teste gratuito de 7 dias e renovam mensalmente via Stripe. Você
          pode alterar ou cancelar seu plano a qualquer momento pelo Portal do Cliente. Valores já cobrados não
          são reembolsáveis, exceto quando exigido por lei.
        </p>
        {/* PENDENTE DE REVISÃO JURÍDICA: só publicado quando GUARANTEE_ENABLED for ligado. */}
        {GUARANTEE_ENABLED && (
          <p>
            Garantia Cadeira Protegida: se, nos primeiros {GUARANTEE_DAYS} dias de plano pago, com o link de
            agendamento publicado e o sinal ativado em pelo menos um serviço, o tenant não receber nenhuma reserva
            online com sinal pago, a Bladiq reembolsa a mensalidade daquele mês mediante solicitação e oferece um
            novo setup assistido. A garantia vale uma vez por tenant.
          </p>
        )}
      </section>
      <section>
        <h2>3. Responsabilidades do tenant</h2>
        <p>
          Os tenants são responsáveis pela exatidão dos seus serviços, preços e dados da equipe, e por cumprir as
          leis de defesa do consumidor e de proteção de dados aplicáveis ao seu negócio, incluindo manter
          atualizados, nas configurações, os dados da sua empresa (razão social, CNPJ, endereço e contato).
        </p>
      </section>
      <section>
        <h2>4. Uso aceitável</h2>
        <p>
          Você não pode usar a plataforma para criar agendamentos fraudulentos, abusar da API pública de
          agendamento, ou tentar contornar a limitação de taxa ou o isolamento entre tenants.
        </p>
      </section>
      <section>
        <h2>5. Proteção de dados pessoais (LGPD)</h2>
        <p>
          Quanto aos dados dos clientes finais do tenant, o tenant é o controlador e a Bladiq é a operadora, nos termos
          da Lei nº 13.709/2018 (LGPD). Essa relação é regida pelo{" "}
          <a href="/dpa">Acordo de Tratamento de Dados Pessoais (DPA)</a>, versão {DPA_VERSION}, que o tenant aceita no
          cadastro e que integra estes Termos. Quanto aos dados da conta do próprio tenant, a Bladiq é a controladora,
          conforme a <a href="/privacy">Política de Privacidade</a>.
        </p>
        <p>
          O tenant não deve registrar dados pessoais sensíveis (por exemplo, dados de saúde) na plataforma, e é
          responsável por ter base legal para os dados que insere e por informar seus clientes. Pedidos de titulares e
          incidentes de segurança seguem o que está no DPA. Encarregado pelo tratamento de dados: {DPO_EMAIL}.
        </p>
      </section>
      <section>
        <h2>6. Responsabilidade</h2>
        <p>
          O serviço é fornecido &ldquo;no estado em que se encontra&rdquo;. Nos limites permitidos por lei, a
          Bladiq não é responsável por danos indiretos ou consequenciais decorrentes do uso da plataforma. Isso não
          limita a responsabilidade que a LGPD ou o Código de Defesa do Consumidor não permitam limitar.
        </p>
      </section>
      <section>
        <h2>7. Rescisão</h2>
        <p>
          Qualquer uma das partes pode encerrar a assinatura a qualquer momento. Após o encerramento, os dados pessoais
          são eliminados ou anonimizados nos termos da cláusula 11 do DPA; os registros de reserva e de pagamento são
          mantidos sem identificação direta pelo prazo exigido pela legislação aplicável.
        </p>
      </section>
    </LegalPage>
  );
}
