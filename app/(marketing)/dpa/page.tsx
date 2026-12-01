import { getLocale } from "next-intl/server";
import {
  COMPANY_CNPJ,
  COMPANY_NAME,
  DPA_EFFECTIVE_DATE,
  DPA_VERSION,
  DPO_EMAIL,
  INCIDENT_NOTICE_HOURS,
  POST_TERMINATION_DELETION_DAYS,
  SUBPROCESSOR_NOTICE_DAYS,
} from "@/lib/legal/data-processing";
import { LegalPage } from "../legal-page";
import { SubprocessorList } from "../subprocessor-list";

/**
 * Acordo de Tratamento de Dados Pessoais (DPA) nos termos da LGPD (Lei nº
 * 13.709/2018): relação controlador/operador (Art. 39). Até 2026-11-27 era um
 * texto curto adaptado do Art. 28 do GDPR. Os números e a lista de
 * subprocessadores vêm de lib/legal/data-processing.ts, que um teste confere
 * contra o que o projeto realmente usa.
 *
 * RASCUNHO TÉCNICO: não é aconselhamento jurídico. Revisar com advogado antes
 * de tratar como definitivo (docs/legal/revisao-lgpd-pendente.md).
 */
export default async function DpaPage() {
  const locale = (await getLocale()) === "en" ? "en" : "pt";
  const [y, m, d] = DPA_EFFECTIVE_DATE.split("-");

  if (locale === "en") {
    return (
      <LegalPage title="Personal Data Processing Agreement (DPA)">
        <p>
          Version {DPA_VERSION}, effective {DPA_EFFECTIVE_DATE}. This Agreement is part of the Terms of Service and governs
          the processing of personal data carried out by {COMPANY_NAME} (CNPJ {COMPANY_CNPJ}), which operates the Bladiq
          platform (&ldquo;Bladiq&rdquo;), on behalf of the business that hires it (the &ldquo;Tenant&rdquo; or
          &ldquo;Controller&rdquo;), in accordance with Brazilian Law No. 13.709/2018 (the General Data Protection Law,
          &ldquo;LGPD&rdquo;). The Tenant accepts it at signup. Acceptance is recorded with the version, date and time, a hash
          of the IP address and the user agent.
        </p>
        <section>
          <h2>1. Definitions and roles</h2>
          <p>
            &ldquo;Personal data&rdquo;, &ldquo;data subject&rdquo;, &ldquo;processing&rdquo;, &ldquo;controller&rdquo;,
            &ldquo;operator&rdquo; and &ldquo;data protection officer&rdquo; have the meaning given in Art. 5 of the LGPD.
          </p>
          <ul>
            <li>
              Data of the Tenant&apos;s end customers (registration, bookings, contacts and notes): the Tenant is the
              Controller (Art. 5, VI) and Bladiq is the Operator (Art. 5, VII). This Agreement governs that relationship.
            </li>
            <li>
              Account data of the Tenant and its team (registration, billing, security and platform use) and business data
              the Tenant publishes in the directory: Bladiq acts as Controller, as described in the Privacy Policy.
            </li>
          </ul>
        </section>
        <section>
          <h2>2. Purpose and data processed</h2>
          <p>
            Bladiq processes the data solely to provide the contracted service: online calendar and bookings, reminders and
            service communications, collection of deposits and payments, the Tenant&apos;s customer records and reports
            (purpose, adequacy and necessity principles, Art. 6, I to III).
          </p>
          <ul>
            <li>Data subjects: the Tenant&apos;s end customers, and the professionals and other users on the Tenant&apos;s team.</li>
            <li>
              Data: identification and contact (name, email, phone); booking data (service, professional, date and time,
              status); notes written by the Tenant about the customer; payment status and amounts; uploaded images (staff and
              business photos); technical data (IP address hash, user agent) and consent records.
            </li>
          </ul>
          <p>Duration: for as long as the subscription lasts, plus the period in clause 11.</p>
        </section>
        <section>
          <h2>3. Sensitive data and data of children and adolescents</h2>
          <p>
            The platform was not designed to process sensitive personal data (Art. 5, II), such as health data, biometrics,
            racial or ethnic origin, religious belief or political opinion. The Tenant must not record it, including in notes
            or other free-text fields, and must not use Bladiq for workflows that require it, such as medical records or
            anamnesis.
          </p>
          <p>
            If the Tenant serves children or adolescents, it is responsible for obtaining the specific consent of at least one
            parent or legal guardian and for processing the data in the minor&apos;s best interest (Art. 14).
          </p>
        </section>
        <section>
          <h2>4. Controller obligations</h2>
          <p>The Tenant declares that it:</p>
          <ul>
            <li>
              has a legal basis (Art. 7) for each processing it instructs, such as performance of the service contract with the
              customer (Art. 7, V) and specific consent for marketing communications (Arts. 7, I and 8);
            </li>
            <li>informs data subjects about the processing (Art. 9), including its use of Bladiq;</li>
            <li>keeps the data it enters accurate and up to date;</li>
            <li>responds directly to data subject requests, with the support described in clause 8.</li>
          </ul>
          <p>
            Instructions: the Tenant instructs Bladiq through this Agreement, the Terms of Service and its use and
            configuration of platform features. An instruction that Bladiq believes violates the LGPD will not be carried out,
            and the Tenant will be informed.
          </p>
        </section>
        <section>
          <h2>5. Bladiq obligations (Operator)</h2>
          <ul>
            <li>process the data only under the Tenant&apos;s documented instructions and for the purposes in clause 2 (Art. 39);</li>
            <li>
              not use the data for its own purposes, such as advertising, sale or sharing with third parties, nor to train
              artificial intelligence models;
            </li>
            <li>
              keep it confidential and limit access to the people who need it to provide the service, all bound by a duty of
              confidentiality;
            </li>
            <li>keep the data of different Tenants logically isolated;</li>
            <li>
              keep a record of the processing operations carried out on the Tenant&apos;s behalf (Art. 37), through the
              platform&apos;s audit trail;
            </li>
            <li>appoint a Data Protection Officer (Art. 41), reachable at {DPO_EMAIL}.</li>
          </ul>
        </section>
        <section>
          <h2>6. Security (Arts. 46 and 47)</h2>
          <p>
            Bladiq adopts technical and administrative measures to protect the data against unauthorized access and against
            accidental or unlawful destruction, loss, alteration, disclosure or dissemination, including:
          </p>
          <ul>
            <li>
              isolation of each Tenant&apos;s data at the database layer (row-level security that denies access when no Tenant
              is identified);
            </li>
            <li>encryption in transit (TLS);</li>
            <li>passwords stored only as hashes;</li>
            <li>two-factor authentication, required of business owners after an adaptation period;</li>
            <li>an audit trail that the application cannot alter;</li>
            <li>rate limiting on public routes;</li>
            <li>removal of sensitive fields from error reports, and a policy of not logging names, emails or phone numbers.</li>
          </ul>
        </section>
        <section>
          <h2>7. Security incidents (Art. 48)</h2>
          <p>
            Bladiq notifies the Tenant, by email to the account owner, without undue delay and within {INCIDENT_NOTICE_HOURS}{" "}
            hours after confirming an incident involving data processed on its behalf. The notice states, as far as known: the
            nature of the incident, the data subjects and data affected, the technical and security measures taken, the
            related risks and the mitigation measures. Bladiq cooperates in the investigation and in remediation.
          </p>
          <p>
            It is for the Tenant, as Controller, to assess whether the incident may cause relevant risk or harm to data
            subjects and, if so, to notify the ANPD and the data subjects within the deadline set by ANPD regulation (Art. 48,
            §1 and ANPD Resolution CD/ANPD No. 15/2024). Bladiq provides the information needed for that notice.
          </p>
        </section>
        <section>
          <h2>8. Data subject rights (Arts. 18 and 19)</h2>
          <p>
            The platform gives the Tenant tools to answer data subject requests, such as exporting data and anonymizing a
            customer record, and end customers with an account can exercise those rights directly. Bladiq assists the Tenant,
            within a time compatible with Art. 19, with requests that depend on it.
          </p>
          <p>
            A data subject who writes to Bladiq about data for which it acts as Operator is directed to the Tenant, and the
            request is forwarded to the Tenant without delay.
          </p>
        </section>
        <section>
          <h2>9. Subprocessors</h2>
          <p>
            The Tenant authorizes Bladiq to use the subprocessors below to provide the service. Bladiq is responsible for their
            acts toward the Tenant and undertakes to engage each of them under equivalent data protection obligations.
          </p>
          <SubprocessorList locale="en" />
          <p>
            Before replacing a subprocessor or adding a new one, Bladiq notifies the Tenant at least {SUBPROCESSOR_NOTICE_DAYS}{" "}
            days in advance, by email and by updating this page. The Tenant may object on legitimate data protection grounds.
            If no solution is found, it may terminate the subscription without penalty.
          </p>
          <p>
            Stripe and, when a user chooses to sign in with a Google account, Google may also act as independent controllers,
            for their own regulatory, anti-fraud and authentication purposes, under their own terms.
          </p>
        </section>
        <section>
          <h2>10. International transfer (Arts. 33 to 36)</h2>
          <p>
            The database and Redis are in the São Paulo region. Some subprocessors, marked &ldquo;Outside Brazil&rdquo; in the
            list, process data in other countries. Bladiq only makes those transfers under one of the grounds in Art. 33, such
            as specific contractual clauses or the standard contractual clauses approved by the ANPD (Resolution CD/ANPD No.
            19/2024), and keeps that documentation available to the Tenant, which authorizes the transfers described here.
          </p>
        </section>
        <section>
          <h2>11. Retention and deletion (Arts. 15 and 16)</h2>
          <p>
            During the term, data stays for as long as the Tenant keeps it on the platform. A deletion request from an end
            customer is met by anonymizing the customer record (name, email, phone, notes and tags), removing the notes and
            cancellation reason from their bookings, replacing the content of their messages, and deleting the photos they
            uploaded, including the copies held by the image provider. Booking and payment records remain without direct
            identification of the data subject, for the period required by applicable tax, accounting and consumer law
            (Art. 16, I). If the photos cannot be deleted, the request is not completed and can be repeated.
          </p>
          <p>
            After the contract ends, Bladiq deletes or anonymizes the personal data it processed as Operator within{" "}
            {POST_TERMINATION_DELETION_DAYS} days, except what it must keep to comply with a legal or regulatory obligation or
            for the regular exercise of rights (Art. 16, I, and Art. 7, VI).
          </p>
        </section>
        <section>
          <h2>12. Audit and demonstration of compliance</h2>
          <p>
            Bladiq provides the Tenant, on reasoned request, the information needed to demonstrate compliance with this
            Agreement and the LGPD. Once a year, or after an incident, the Tenant may request an audit by an independent third
            party bound by confidentiality, with {SUBPROCESSOR_NOTICE_DAYS} days&apos; notice and without access to other
            Tenants&apos; data.
          </p>
        </section>
        <section>
          <h2>13. Liability (Arts. 42 to 45)</h2>
          <p>
            Each party answers for the damage it causes as provided in the LGPD. Bladiq is jointly liable with the Controller
            when it fails to comply with data protection law or with the Controller&apos;s lawful instructions (Art. 42, §1,
            I). The liability limits in the Terms of Service apply to the extent the law allows.
          </p>
        </section>
        <section>
          <h2>14. Term, changes and governing law</h2>
          <p>
            This Agreement lasts while Bladiq processes data on the Tenant&apos;s behalf. A material change is announced at
            least {SUBPROCESSOR_NOTICE_DAYS} days in advance, and acceptance of each version is recorded. It is governed by
            Brazilian law.
          </p>
          <p>
            Data Protection Officer: {DPO_EMAIL}. Company details: <a href="/empresa">Company Information</a>.
          </p>
        </section>
      </LegalPage>
    );
  }

  return (
    <LegalPage title="Acordo de Tratamento de Dados Pessoais (DPA)">
      <p>
        Versão {DPA_VERSION}, em vigor desde {d}.{m}.{y}. Este Acordo integra os Termos de Serviço e disciplina o tratamento
        de dados pessoais feito pela {COMPANY_NAME} (CNPJ {COMPANY_CNPJ}), que opera a plataforma Bladiq (&ldquo;Bladiq&rdquo;),
        em nome do negócio que a contrata (&ldquo;Tenant&rdquo; ou &ldquo;Controlador&rdquo;), em conformidade com a Lei nº
        13.709/2018 (Lei Geral de Proteção de Dados, &ldquo;LGPD&rdquo;). O Tenant o aceita no cadastro. O aceite é registrado
        com a versão, a data e a hora, o hash do endereço IP e o agente de usuário.
      </p>
      <section>
        <h2>1. Definições e papéis</h2>
        <p>
          Os termos &ldquo;dado pessoal&rdquo;, &ldquo;titular&rdquo;, &ldquo;tratamento&rdquo;, &ldquo;controlador&rdquo;,
          &ldquo;operador&rdquo; e &ldquo;encarregado&rdquo; têm o significado do Art. 5º da LGPD.
        </p>
        <ul>
          <li>
            Dados dos clientes finais do Tenant (cadastro, reservas, contatos e anotações): o Tenant é o Controlador (Art. 5º,
            VI) e a Bladiq é a Operadora (Art. 5º, VII). É a relação que este Acordo regula.
          </li>
          <li>
            Dados de conta do próprio Tenant e de sua equipe (cadastro, cobrança, segurança e uso da plataforma) e dados do
            negócio que o Tenant publica no diretório: a Bladiq atua como Controladora, nos termos da Política de
            Privacidade.
          </li>
        </ul>
      </section>
      <section>
        <h2>2. Finalidade e dados tratados</h2>
        <p>
          A Bladiq trata os dados exclusivamente para prestar o serviço contratado: agenda e reservas online, lembretes e
          comunicações do atendimento, cobrança de sinais e pagamentos, cadastro de clientes e relatórios do Tenant
          (princípios da finalidade, da adequação e da necessidade, Art. 6º, I a III).
        </p>
        <ul>
          <li>Titulares: clientes finais do Tenant, e profissionais e demais usuários da equipe do Tenant.</li>
          <li>
            Dados: identificação e contato (nome, e-mail, telefone); dados de agendamento (serviço, profissional, data e hora,
            situação); anotações escritas pelo Tenant sobre o cliente; situação e valores de pagamento; imagens enviadas
            (fotos da equipe e do negócio); dados técnicos (hash do endereço IP, agente de usuário) e registros de
            consentimento.
          </li>
        </ul>
        <p>Duração: a vigência da assinatura, mais o prazo da cláusula 11.</p>
      </section>
      <section>
        <h2>3. Dados sensíveis e dados de crianças e adolescentes</h2>
        <p>
          A plataforma não foi desenhada para tratar dados pessoais sensíveis (Art. 5º, II), como dados de saúde, biometria,
          origem racial ou étnica, convicção religiosa ou opinião política. O Tenant não deve registrá-los, nem nas anotações
          nem em outros campos livres, e não deve usar a Bladiq para fluxos que os exijam, como prontuário ou anamnese.
        </p>
        <p>
          Se o Tenant atender crianças e adolescentes, é dele a responsabilidade de obter o consentimento específico de ao
          menos um dos pais ou do responsável legal e de tratar os dados no melhor interesse do menor (Art. 14).
        </p>
      </section>
      <section>
        <h2>4. Obrigações do Controlador</h2>
        <p>O Tenant declara que:</p>
        <ul>
          <li>
            possui base legal (Art. 7º) para cada tratamento que instrui, como a execução do contrato de serviço com o
            cliente (Art. 7º, V) e o consentimento específico para comunicações de marketing (Arts. 7º, I, e 8º);
          </li>
          <li>informa os titulares sobre o tratamento (Art. 9º), inclusive sobre o uso da Bladiq;</li>
          <li>mantém exatos e atualizados os dados que insere;</li>
          <li>atende diretamente os pedidos dos titulares, com o apoio previsto na cláusula 8.</li>
        </ul>
        <p>
          Instruções: o Tenant instrui a Bladiq por este Acordo, pelos Termos de Serviço e pelo uso e configuração dos
          recursos da plataforma. Instrução que a Bladiq entenda violar a LGPD não será cumprida, e o Tenant será informado.
        </p>
      </section>
      <section>
        <h2>5. Obrigações da Bladiq (Operadora)</h2>
        <ul>
          <li>tratar os dados só conforme as instruções documentadas do Tenant e para as finalidades da cláusula 2 (Art. 39);</li>
          <li>
            não usar os dados para fins próprios, como publicidade, venda ou compartilhamento com terceiros, nem para treinar
            modelos de inteligência artificial;
          </li>
          <li>
            manter sigilo e limitar o acesso aos dados às pessoas que precisam dele para prestar o serviço, todas sujeitas a
            dever de confidencialidade;
          </li>
          <li>manter isolados, logicamente, os dados de Tenants diferentes;</li>
          <li>
            manter o registro das operações de tratamento realizadas em nome do Tenant (Art. 37), por meio da trilha de
            auditoria da plataforma;
          </li>
          <li>indicar o Encarregado (Art. 41), que atende pelo e-mail {DPO_EMAIL}.</li>
        </ul>
      </section>
      <section>
        <h2>6. Segurança (Arts. 46 e 47)</h2>
        <p>
          A Bladiq adota medidas técnicas e administrativas para proteger os dados contra acessos não autorizados e contra
          situações acidentais ou ilícitas de destruição, perda, alteração, comunicação ou difusão, entre elas:
        </p>
        <ul>
          <li>
            isolamento dos dados de cada Tenant na camada do banco de dados (segurança em nível de linha, que nega o acesso
            quando não há um Tenant identificado);
          </li>
          <li>criptografia em trânsito (TLS);</li>
          <li>senhas armazenadas apenas como hash;</li>
          <li>autenticação em dois fatores, exigida dos proprietários dos negócios após um prazo de adaptação;</li>
          <li>trilha de auditoria que a aplicação não consegue alterar;</li>
          <li>limitação de taxa nas rotas públicas;</li>
          <li>remoção de campos sensíveis dos relatórios de erro e política de não registrar nome, e-mail nem telefone em logs.</li>
        </ul>
      </section>
      <section>
        <h2>7. Incidentes de segurança (Art. 48)</h2>
        <p>
          A Bladiq avisa o Tenant, por e-mail ao responsável da conta, sem demora e em até {INCIDENT_NOTICE_HOURS} horas depois
          de confirmar um incidente que envolva dados tratados em nome dele. O aviso informa, conforme se saiba: a natureza do
          incidente, os titulares e os dados afetados, as medidas técnicas e de segurança adotadas, os riscos relacionados e as
          medidas de mitigação. A Bladiq coopera na apuração e na correção.
        </p>
        <p>
          Cabe ao Tenant, como Controlador, avaliar se o incidente pode acarretar risco ou dano relevante aos titulares e, em
          caso positivo, comunicar a ANPD e os titulares no prazo da regulamentação da ANPD (Art. 48, § 1º, e Resolução
          CD/ANPD nº 15/2024). A Bladiq fornece as informações necessárias para essa comunicação.
        </p>
      </section>
      <section>
        <h2>8. Direitos dos titulares (Arts. 18 e 19)</h2>
        <p>
          A plataforma oferece recursos para o Tenant atender os pedidos dos titulares, como a exportação dos dados e a
          anonimização do cadastro do cliente, e clientes finais com conta podem exercer esses direitos diretamente. A Bladiq
          auxilia o Tenant, em prazo compatível com o do Art. 19, nos pedidos que dependam dela.
        </p>
        <p>
          O titular que escrever à Bladiq sobre dados em que ela atua como Operadora é orientado a procurar o Tenant, e o
          pedido é encaminhado ao Tenant sem demora.
        </p>
      </section>
      <section>
        <h2>9. Subprocessadores</h2>
        <p>
          O Tenant autoriza a Bladiq a usar os subprocessadores abaixo para prestar o serviço. A Bladiq responde pelos atos
          deles perante o Tenant e se compromete a contratar cada um com obrigações de proteção de dados equivalentes.
        </p>
        <SubprocessorList locale="pt" />
        <p>
          Antes de trocar um subprocessador ou incluir um novo, a Bladiq avisa o Tenant com ao menos {SUBPROCESSOR_NOTICE_DAYS}{" "}
          dias de antecedência, por e-mail e pela atualização desta página. O Tenant pode se opor por motivo legítimo ligado à
          proteção de dados. Sem solução, pode encerrar a assinatura sem multa.
        </p>
        <p>
          A Stripe e, quando o usuário escolhe entrar com a conta Google, o Google podem atuar também como controladores
          independentes, para as próprias finalidades regulatórias, antifraude e de autenticação, conforme seus termos.
        </p>
      </section>
      <section>
        <h2>10. Transferência internacional (Arts. 33 a 36)</h2>
        <p>
          O banco de dados e o Redis ficam na região de São Paulo. Alguns subprocessadores, marcados como &ldquo;Fora do
          Brasil&rdquo; na lista, tratam dados em outros países. A Bladiq só faz essas transferências amparada em uma das
          hipóteses do Art. 33, como cláusulas contratuais específicas ou as cláusulas-padrão aprovadas pela ANPD (Resolução
          CD/ANPD nº 19/2024), e mantém essa documentação à disposição do Tenant, que autoriza as transferências aqui
          descritas.
        </p>
      </section>
      <section>
        <h2>11. Retenção e eliminação (Arts. 15 e 16)</h2>
        <p>
          Durante a vigência, os dados ficam pelo tempo em que o Tenant os mantiver na plataforma. O pedido de eliminação de
          um cliente final é atendido pela anonimização do cadastro (nome, e-mail, telefone, anotações e etiquetas), pela
          remoção das anotações e do motivo de cancelamento das reservas dele, pela substituição do conteúdo das mensagens
          e pela exclusão das fotos que ele enviou, inclusive as cópias no provedor de imagens. Os registros de reserva e de
          pagamento permanecem sem identificação direta do titular, pelo prazo exigido pela legislação fiscal, contábil e
          consumerista aplicável (Art. 16, I). Se as fotos não puderem ser excluídas, o pedido não é concluído e pode ser
          repetido.
        </p>
        <p>
          Encerrado o contrato, a Bladiq elimina ou anonimiza, em até {POST_TERMINATION_DELETION_DAYS} dias, os dados
          pessoais que tratou como Operadora, exceto o que precisar guardar para cumprir obrigação legal ou regulatória ou
          para o exercício regular de direitos (Art. 16, I, e Art. 7º, VI).
        </p>
      </section>
      <section>
        <h2>12. Auditoria e demonstração de conformidade</h2>
        <p>
          A Bladiq fornece ao Tenant, mediante pedido fundamentado, as informações necessárias para demonstrar o cumprimento
          deste Acordo e da LGPD. Uma vez por ano, ou após um incidente, o Tenant pode pedir uma auditoria por terceiro
          independente sujeito a sigilo, com aviso prévio de {SUBPROCESSOR_NOTICE_DAYS} dias e sem acesso a dados de outros
          Tenants.
        </p>
      </section>
      <section>
        <h2>13. Responsabilidade (Arts. 42 a 45)</h2>
        <p>
          Cada parte responde pelos danos que causar, na forma da LGPD. A Bladiq responde solidariamente com o Controlador
          quando descumprir a legislação de proteção de dados ou as instruções lícitas dele (Art. 42, § 1º, I). Os limites de
          responsabilidade dos Termos de Serviço valem no que a lei permitir.
        </p>
      </section>
      <section>
        <h2>14. Vigência, alterações e lei aplicável</h2>
        <p>
          Este Acordo vale enquanto a Bladiq tratar dados em nome do Tenant. Mudança material é comunicada com ao menos{" "}
          {SUBPROCESSOR_NOTICE_DAYS} dias de antecedência, e o aceite de cada versão fica registrado. Rege-se pela legislação
          brasileira.
        </p>
        <p>
          Encarregado pelo tratamento de dados: {DPO_EMAIL}. Dados da empresa: <a href="/empresa">Dados da Empresa</a>.
        </p>
      </section>
    </LegalPage>
  );
}
