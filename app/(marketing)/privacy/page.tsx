import { getLocale } from "next-intl/server";
import { LegalPage } from "../legal-page";
import { SubprocessorList } from "../subprocessor-list";

/**
 * Até 2026-09-24 esta política citava só GDPR (Art. 6/27) e retenção GoBD
 * de 10 anos, porque o mercado então-alvo era a Alemanha. Com o pivô para
 * o Brasil (ver PRODUCT.md), a base legal citada passa a ser a LGPD (Lei
 * 13.709/2018) e a exigência de representante na UE (Art. 27 GDPR) deixa
 * de se aplicar — a CazaTech é brasileira, sem a lacuna que esse artigo
 * endereçava. ATENÇÃO: conteúdo legal, revisar com advogado antes de
 * tratar como definitivo (ver docs/marketing/plan.md §13) — em especial o
 * prazo de retenção de registros de agendamento/pagamento abaixo, que não
 * assume mais o prazo fiscal alemão e ainda não tem prazo brasileiro
 * confirmado por um profissional.
 */
export default async function PrivacyPage() {
  const locale = (await getLocale()) === "en" ? "en" : "pt";

  if (locale === "en") {
    return (
      <LegalPage title="Privacy Policy">
        <p>Last updated: 2026-11-27.</p>
        <section>
          <h2>1. Who we are</h2>
          <p>
            Bladiq is operated by CazaTech (CNPJ 34.496.827/0001-50), Avenida 9 de Julho 1981, São Paulo, Brazil
            (&ldquo;we&rdquo;, &ldquo;us&rdquo;). We operate a booking platform used by local businesses
            (&ldquo;tenants&rdquo;) to manage appointments. This policy explains how we process personal data when
            you visit our platform, sign up as a tenant, or book an appointment through a tenant&apos;s page. Full
            company and contact details are listed in our <a href="/empresa">Company Information</a>.
          </p>
        </section>
        <section>
          <h2>2. Data we collect</h2>
          <ul>
            <li>Account data: name, email, hashed password, organization details.</li>
            <li>Booking data: name, email, phone (optional), appointment details, payment status.</li>
            <li>Payment data: processed entirely by Stripe — we never store card numbers.</li>
            <li>Technical data: IP address, request logs (for security and rate limiting), cookies.</li>
            <li>Device fingerprint: collected at sign-up and subscription checkout, for fraud prevention.</li>
            <li>
              Uploaded images: staff photos and business logos or cover images you choose to upload, stored via
              Cloudinary.
            </li>
          </ul>
        </section>
        <section>
          <h2>3. How we use your data and our legal basis (LGPD, Art. 7)</h2>
          <ul>
            <li>To create and manage your booking or subscription — contract performance, Art. 7(V).</li>
            <li>
              To prevent fraud, apply rate limits, and keep the service secure — legitimate interest, Art. 7(IX).
            </li>
            <li>
              To keep tax and payment records — legal/regulatory obligation, Art. 7(II). The exact retention period
              required under Brazilian tax and consumer law is being confirmed with legal counsel; see §4 below.
            </li>
            <li>
              To send marketing emails or set non-essential cookies — consent, Art. 7(I), only where you&apos;ve
              opted in.
            </li>
          </ul>
        </section>
        <section>
          <h2>4. How long we keep data</h2>
          <ul>
            <li>
              Customer personal data (name, email, phone, notes): kept while your account or organization is
              active; anonymized on request or account erasure.
            </li>
            <li>
              Booking and payment records: kept for as long as applicable Brazilian tax and consumer-protection
              obligations require, even after an erasure request — only directly identifying fields are anonymized,
              the underlying records are not deleted. The exact retention period is under legal review; this
              section will be updated once confirmed (previously stated as 10 years under German tax law, which no
              longer applies to this product).
            </li>
            <li>Security and audit logs: kept only as long as needed for the purpose they were collected for.</li>
          </ul>
        </section>
        <section>
          <h2>5. Who we share data with (subprocessors)</h2>
          <SubprocessorList locale="en" withDetails={false} />
          <p>
            Google also receives your account data if you choose to sign in with Google (OAuth); in that case it acts as an independent controller. Details of what each subprocessor processes, and where, are in the <a href="/dpa">Data Processing Agreement</a>.
          </p>
        </section>
        <section>
          <h2>6. International transfers</h2>
          <p>
            Our database and Redis are hosted in the São Paulo region, in Brazil. Some subprocessors, marked as outside Brazil in the Data Processing Agreement, process data in other countries. We only make those transfers under one of the grounds in Art. 33 of the LGPD, such as specific contractual clauses or the standard contractual clauses approved by the ANPD, and we keep that documentation available.
          </p>
        </section>
        <section>
          <h2>7. Cookies</h2>
          <p>
            We use only the cookies necessary to keep you signed in and to run the booking flow, plus cookie-free
            aggregate analytics (Vercel Analytics). We do not use third-party advertising or cross-site tracking
            cookies.
          </p>
        </section>
        <section>
          <h2>8. Automated decision-making</h2>
          <p>
            We do not use your personal data for automated decision-making or profiling that produces legal or
            similarly significant effects.
          </p>
        </section>
        <section>
          <h2>9. Your rights (LGPD, Art. 18)</h2>
          <p>
            You may request access, correction, anonymization, or export (portability) of your personal data.
            If you have a customer account, you can download a copy of your data or ask for it to be deleted at any
            time from the Profile page of your account, or by contacting us at privacy@bladiq.com. Booking and payment
            records are retained where legally required (see §4) even after an erasure request, and only directly
            identifying fields are anonymized. You also have the right to lodge a complaint with the ANPD (Autoridade Nacional
            de Proteção de Dados), Brazil&apos;s data protection authority.
          </p>
        </section>
        <section>
          <h2>10. Contact for data protection matters</h2>
          <p>
            Email: privacy@bladiq.com. CazaTech is established in Brazil (São Paulo), so no foreign-representative
            appointment is required under the LGPD.
          </p>
        </section>
        <section>
          <h2>11. Changes to this policy</h2>
          <p>We may update this policy as the service evolves. We will change the date above when we do.</p>
        </section>
      </LegalPage>
    );
  }

  return (
    <LegalPage title="Política de Privacidade">
      <p>Última atualização: 27.11.2026.</p>
      <section>
        <h2>1. Quem somos</h2>
        <p>
          A Bladiq é operada pela CazaTech (CNPJ 34.496.827/0001-50), Avenida 9 de Julho, 1981, São Paulo, Brasil
          (&ldquo;nós&rdquo;). Operamos uma plataforma de agendamento usada por negócios locais
          (&ldquo;tenants&rdquo;) para gerenciar compromissos. Esta política explica como tratamos dados pessoais
          quando você visita nossa plataforma, se cadastra como tenant, ou agenda um horário pela página de um
          tenant. Os dados completos da empresa estão nos nossos <a href="/empresa">Dados da Empresa</a>.
        </p>
      </section>
      <section>
        <h2>2. Dados que coletamos</h2>
        <ul>
          <li>Dados de conta: nome, e-mail, senha com hash, dados da organização.</li>
          <li>Dados de agendamento: nome, e-mail, telefone (opcional), detalhes do compromisso, status de pagamento.</li>
          <li>Dados de pagamento: processados inteiramente pela Stripe — nunca armazenamos números de cartão.</li>
          <li>Dados técnicos: endereço IP, logs de requisição (para segurança e limitação de taxa), cookies.</li>
          <li>Fingerprint de dispositivo: coletado no cadastro e no checkout da assinatura, para prevenção de fraude.</li>
          <li>
            Imagens enviadas: fotos de equipe e logos ou imagens de capa que você opta por enviar, armazenadas via
            Cloudinary.
          </li>
        </ul>
      </section>
      <section>
        <h2>3. Como usamos seus dados e nossa base legal (LGPD, Art. 7º)</h2>
        <ul>
          <li>Para criar e gerenciar seu agendamento ou assinatura — execução de contrato, Art. 7º, V.</li>
          <li>
            Para prevenir fraude, aplicar limitação de taxa e manter o serviço seguro — legítimo interesse, Art.
            7º, IX.
          </li>
          <li>
            Para manter registros fiscais e de pagamento — cumprimento de obrigação legal/regulatória, Art. 7º,
            II. O prazo exato exigido pela legislação fiscal e consumerista brasileira está em confirmação com
            assessoria jurídica; ver §4 abaixo.
          </li>
          <li>
            Para enviar e-mails de marketing ou definir cookies não essenciais — consentimento, Art. 7º, I, apenas
            quando você autorizar.
          </li>
        </ul>
      </section>
      <section>
        <h2>4. Por quanto tempo mantemos os dados</h2>
        <ul>
          <li>
            Dados pessoais de clientes (nome, e-mail, telefone, notas): mantidos enquanto sua conta ou organização
            estiver ativa; anonimizados mediante solicitação ou apagamento de conta.
          </li>
          <li>
            Registros de agendamento e pagamento: mantidos pelo prazo exigido pelas obrigações fiscais e de defesa
            do consumidor aplicáveis no Brasil, mesmo após um pedido de apagamento — apenas os campos diretamente
            identificáveis são anonimizados, os registros em si não são apagados. O prazo exato está em revisão
            jurídica; esta seção será atualizada assim que confirmado (a versão anterior indicava 10 anos pela lei
            fiscal alemã, que não se aplica mais a este produto).
          </li>
          <li>Logs de segurança e auditoria: mantidos apenas pelo tempo necessário à finalidade para a qual foram coletados.</li>
        </ul>
      </section>
      <section>
        <h2>5. Com quem compartilhamos dados (subprocessadores)</h2>
        <SubprocessorList locale="pt" withDetails={false} />
        <p>
          O Google também recebe os dados da sua conta se você optar por entrar com o Google (OAuth); nesse caso ele atua como controlador independente. O que cada subprocessador trata, e onde, está no <a href="/dpa">Acordo de Tratamento de Dados Pessoais</a>.
        </p>
      </section>
      <section>
        <h2>6. Transferência internacional de dados</h2>
        <p>
          Nosso banco de dados e o Redis ficam hospedados na região de São Paulo, no Brasil. Alguns subprocessadores, indicados como fora do Brasil no Acordo de Tratamento de Dados Pessoais, tratam dados em outros países. Só fazemos essas transferências amparados em uma das hipóteses do Art. 33 da LGPD, como cláusulas contratuais específicas ou as cláusulas-padrão aprovadas pela ANPD, e mantemos essa documentação à disposição.
        </p>
      </section>
      <section>
        <h2>7. Cookies</h2>
        <p>
          Usamos apenas os cookies necessários para manter você conectado e operar o fluxo de agendamento, além de
          análise agregada sem cookies (Vercel Analytics). Não usamos cookies de publicidade de terceiros ou
          rastreamento entre sites.
        </p>
      </section>
      <section>
        <h2>8. Decisão automatizada</h2>
        <p>
          Não usamos seus dados pessoais para decisões automatizadas ou perfilamento que produzam efeitos
          jurídicos ou similarmente significativos.
        </p>
      </section>
      <section>
        <h2>9. Seus direitos (LGPD, Art. 18)</h2>
        <p>
          Você pode solicitar acesso, correção, anonimização ou exportação (portabilidade) dos seus dados
          pessoais. Se você tem uma conta de cliente, pode baixar uma cópia dos seus dados ou pedir a eliminação
          deles a qualquer momento pela página Perfil da sua conta, ou escrevendo para privacy@bladiq.com.
          Registros de agendamento e pagamento são mantidos quando legalmente exigido (ver §4) mesmo após um pedido
          de apagamento, e apenas os campos diretamente identificáveis são anonimizados. Você
          também tem o direito de apresentar reclamação à ANPD (Autoridade Nacional de Proteção de Dados).
        </p>
      </section>
      <section>
        <h2>10. Contato para questões de proteção de dados</h2>
        <p>
          E-mail: privacy@bladiq.com. A CazaTech é estabelecida no Brasil (São Paulo), então não há exigência de
          representante estrangeiro sob a LGPD.
        </p>
      </section>
      <section>
        <h2>11. Alterações a esta política</h2>
        <p>Podemos atualizar esta política conforme o serviço evolui. A data acima será alterada quando isso acontecer.</p>
      </section>
    </LegalPage>
  );
}
