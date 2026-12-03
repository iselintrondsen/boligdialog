-- ============================================================================
-- Migrasjon 005: fiks for åpen lesetilgang i "documents"-bucketen
-- ----------------------------------------------------------------------------
-- Kjør i Supabase → SQL Editor.
--
-- Den gamle SELECT-policyen på storage.objects krevde bare at man var
-- innlogget (auth.role() = 'authenticated') — ikke at man faktisk hadde noe
-- med filen å gjøre. Alle opplastede filer i appen (dokumenter,
-- feilmeldingsbilder, inspeksjonsbilder) ligger i denne ene bucketen, så
-- dette ga enhver innlogget bruker lesetilgang til absolutt alle filer i
-- systemet.
--
-- Ny policy krever at filstien faktisk matcher en rad i documents,
-- issue_images eller inspection_photos som brukeren allerede har tilgang
-- til via de etablerte RLS-reglene på de tabellene.
-- ============================================================================

DROP POLICY IF EXISTS "Autentiserte brukere kan lese dokumenter" ON storage.objects;

CREATE POLICY "Kan kun lese filer man har tilgang til"
  ON storage.objects FOR SELECT
  USING (
    bucket_id = 'documents'
    AND (
      EXISTS (
        SELECT 1 FROM public.documents d
        WHERE d.storage_path = storage.objects.name
        AND EXISTS (
          SELECT 1 FROM public.units u
          WHERE u.id = d.unit_id
          AND (u.tenant_id = auth.uid() OR EXISTS (
            SELECT 1 FROM public.properties p
            WHERE p.id = u.property_id AND p.landlord_id = auth.uid()
          ))
        )
      )
      OR EXISTS (
        SELECT 1 FROM public.issue_images ii
        JOIN public.issues i ON i.id = ii.issue_id
        WHERE ii.storage_path = storage.objects.name
        AND (i.tenant_id = auth.uid() OR EXISTS (
          SELECT 1 FROM public.units u
          JOIN public.properties p ON p.id = u.property_id
          WHERE u.id = i.unit_id AND p.landlord_id = auth.uid()
        ))
      )
      OR EXISTS (
        SELECT 1 FROM public.inspection_photos ip
        JOIN public.inspection_items item ON item.id = ip.item_id
        JOIN public.inspection_reports r ON r.id = item.report_id
        WHERE ip.storage_path = storage.objects.name
        AND (r.landlord_id = auth.uid() OR EXISTS (
          SELECT 1 FROM public.units WHERE id = r.unit_id AND tenant_id = auth.uid()
        ))
      )
    )
  );
