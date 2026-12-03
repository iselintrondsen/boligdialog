-- ============================================================================
-- Migrasjon 006: trygg forhåndsvisning av invitasjon for ikke-innloggede
-- ----------------------------------------------------------------------------
-- Kjør i Supabase → SQL Editor.
--
-- /invite/[token] må kunne vise adresse, enhet og leie FØR brukeren er
-- innlogget (de skal jo nettopp registrere seg der). RLS på "invitations",
-- "units" og "properties" krever alle auth.uid(), så en direkte SELECT
-- derfra returnerer alltid tomt for en anonym besøkende — flyten er altså
-- ødelagt slik den står i dag.
--
-- Løsningen er IKKE å åpne opp RLS på disse tabellene for anon (det ville
-- latt hvem som helst liste ut alle invitasjoner/adresser uten å kjenne
-- noen kode). I stedet: en SECURITY DEFINER-funksjon som bare returnerer
-- nøyaktig den ene invitasjonen som matcher det eksakte tokenet man
-- allerede har fått tilsendt, og ikke noe mer.
-- ============================================================================

CREATE OR REPLACE FUNCTION public.get_invite_preview(p_token TEXT)
RETURNS TABLE (
  id UUID,
  unit_id UUID,
  email TEXT,
  status TEXT,
  expires_at TIMESTAMPTZ,
  unit_number TEXT,
  monthly_rent NUMERIC,
  address TEXT,
  city TEXT,
  postal_code TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT
    i.id, i.unit_id, i.email, i.status, i.expires_at,
    u.unit_number, u.monthly_rent,
    p.address, p.city, p.postal_code
  FROM public.invitations i
  JOIN public.units u ON u.id = i.unit_id
  JOIN public.properties p ON p.id = u.property_id
  WHERE i.token = p_token
  LIMIT 1;
$$;

REVOKE ALL ON FUNCTION public.get_invite_preview(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_invite_preview(TEXT) TO anon, authenticated;
