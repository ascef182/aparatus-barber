-- Privilégio mínimo: o GRANT ... ON ALL TABLES de 20260720120000_add_rls_policies
-- também deu à role de runtime leitura e escrita em "_prisma_migrations". O app
-- nunca usa essa tabela; quem aplica migration é o dono (DATABASE_URL).
REVOKE ALL ON TABLE "_prisma_migrations" FROM app_runtime;
