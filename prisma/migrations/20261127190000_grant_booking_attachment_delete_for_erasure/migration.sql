-- A migração 20260924130001 deixou bookingAttachment só de inserção para a role
-- de runtime. Mas a eliminação de dados do titular (LGPD, Art. 18, VI) precisa
-- apagar as fotos de referência que ele enviou: sem DELETE, elas ficavam no
-- banco para sempre. O UPDATE continua revogado (anexo nunca é alterado).
-- O isolamento por tenant segue valendo: a política de RLS da tabela se aplica
-- ao DELETE também.
GRANT DELETE ON "bookingAttachment" TO app_runtime;
