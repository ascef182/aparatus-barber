-- Privilégio mínimo: o GRANT ... ON ALL TABLES de 20260720120000_add_rls_policies
-- também deu à role de runtime leitura e escrita em "_prisma_migrations". O app
-- nunca usa essa tabela; quem aplica migration é o dono (DATABASE_URL).
-- A tabela é criada pelo `migrate deploy`, mas não existe no shadow database do
-- `migrate diff`/`migrate dev`, por isso a condição.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public._prisma_migrations FROM app_runtime;
  END IF;
END
$$;
