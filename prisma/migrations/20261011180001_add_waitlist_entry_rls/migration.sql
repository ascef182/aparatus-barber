-- RLS pra waitlistEntry, mesmo padrão de 20260924130001_add_booking_attachment_rls
-- (grants pra app_runtime já vieram automáticos via ALTER DEFAULT PRIVILEGES
-- de 20260720120000_add_rls_policies). NÃO é append-only como bookingAttachment/
-- auditLog/notificationLog: o ciclo de vida ACTIVE -> NOTIFIED -> CLAIMED/EXPIRED
-- -> (de volta a ACTIVE, ver expireStaleWaitlistNotifications) exige UPDATE
-- normal pela app, então não revogamos UPDATE/DELETE aqui.
ALTER TABLE "waitlistEntry" ENABLE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "waitlistEntry"
  USING ("organizationId" = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on')
  WITH CHECK ("organizationId" = current_setting('app.tenant_id', true) OR current_setting('app.bypass_rls', true) = 'on');
