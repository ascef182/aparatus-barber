/**
 * Páginas públicas deste grupo (termos, privacidade, DPA, dados da empresa,
 * diretório). Usam os mesmos tokens do design system Fernly (app/globals.css)
 * que o dashboard e a landing, então seguem o tema claro/escuro e o acento
 * escolhidos. Conteúdo das páginas não muda.
 */
export default function MarketingLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="bg-background text-foreground min-h-screen">
      {children}
    </div>
  );
}
