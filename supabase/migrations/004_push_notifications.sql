-- ============================================================================
-- Migrasjon 004: push-varsler for nye meldinger og feilmeldinger
-- ----------------------------------------------------------------------------
-- Kjør hele denne i Supabase → SQL Editor. Idempotent.
--
-- Sender push direkte fra Postgres via pg_net til Expo sin push-API
-- (https://exp.host/--/api/v2/push/send) når:
--   - en ny melding opprettes  -> varsler motparten i leieforholdet
--   - en ny feilmelding opprettes -> varsler utleier
--
-- Expo sin push-API krever ingen autentisering for vanlig sending, så det
-- trengs ingen Edge Function eller service-nøkkel her.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pg_net;

-- Felles hjelpefunksjon for å sende én push ---------------------------------
CREATE OR REPLACE FUNCTION public.send_expo_push(p_token TEXT, p_title TEXT, p_body TEXT, p_data JSONB DEFAULT '{}'::jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF p_token IS NULL OR p_token = '' THEN
    RETURN;
  END IF;

  PERFORM net.http_post(
    url := 'https://exp.host/--/api/v2/push/send',
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb,
    body := jsonb_build_object('to', p_token, 'title', p_title, 'body', p_body, 'data', p_data)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.send_expo_push(TEXT, TEXT, TEXT, JSONB) FROM PUBLIC, anon, authenticated;

-- Ny melding -> varsle motparten ---------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_new_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_landlord_id UUID;
  v_tenant_id UUID;
  v_recipient_token TEXT;
  v_sender_name TEXT;
BEGIN
  SELECT p.landlord_id, u.tenant_id INTO v_landlord_id, v_tenant_id
  FROM units u JOIN properties p ON p.id = u.property_id
  WHERE u.id = NEW.unit_id;

  SELECT full_name INTO v_sender_name FROM users WHERE id = NEW.sender_id;

  IF NEW.sender_id = v_landlord_id THEN
    SELECT push_token INTO v_recipient_token FROM users WHERE id = v_tenant_id;
  ELSE
    SELECT push_token INTO v_recipient_token FROM users WHERE id = v_landlord_id;
  END IF;

  PERFORM public.send_expo_push(
    v_recipient_token,
    COALESCE(v_sender_name, 'Ny melding'),
    NEW.content,
    jsonb_build_object('type', 'message', 'unit_id', NEW.unit_id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_new_message ON public.messages;
CREATE TRIGGER trg_notify_new_message
  AFTER INSERT ON public.messages
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_message();

-- Ny feilmelding -> varsle utleier --------------------------------------------
CREATE OR REPLACE FUNCTION public.notify_new_issue()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_landlord_token TEXT;
  v_tenant_name TEXT;
BEGIN
  SELECT u2.push_token INTO v_landlord_token
  FROM units un
  JOIN properties p ON p.id = un.property_id
  JOIN users u2 ON u2.id = p.landlord_id
  WHERE un.id = NEW.unit_id;

  SELECT full_name INTO v_tenant_name FROM users WHERE id = NEW.tenant_id;

  PERFORM public.send_expo_push(
    v_landlord_token,
    'Ny feilmelding',
    COALESCE(v_tenant_name, 'En leietaker') || ': ' || NEW.title,
    jsonb_build_object('type', 'issue', 'unit_id', NEW.unit_id, 'issue_id', NEW.id)
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_new_issue ON public.issues;
CREATE TRIGGER trg_notify_new_issue
  AFTER INSERT ON public.issues
  FOR EACH ROW EXECUTE FUNCTION public.notify_new_issue();
