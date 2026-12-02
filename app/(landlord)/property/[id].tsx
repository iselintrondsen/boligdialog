import { useState, useEffect, useCallback } from 'react';
import { View, Text, FlatList, TouchableOpacity, Modal, TextInput, StyleSheet, ActivityIndicator, Alert, KeyboardAvoidingView, Platform, ScrollView, Image } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { DocsModal } from '@/components/DocsModal';
import { ExpensesModal } from '@/components/ExpensesModal';
import { UnitDetailSheet, UnitSheetData } from '@/components/UnitDetailSheet';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/stores/authStore';
import { PropertyRow, UnitRow, DocumentCategory, LeaseRow } from '@/lib/types';
import { Ionicons } from '@expo/vector-icons';


const DOC_CATEGORIES: { key: DocumentCategory; label: string; icon: string }[] = [
  { key: 'contract',  label: 'Kontrakt',   icon: 'document-text-outline' },
  { key: 'rules',     label: 'Husregler',  icon: 'list-outline' },
  { key: 'receipt',   label: 'Kvittering', icon: 'receipt-outline' },
  { key: 'other',     label: 'Annet',      icon: 'attach-outline' },
];

function isImage(name: string) { return /\.(jpg|jpeg|png|gif|webp|heic|heif|bmp|tiff|tif|svg)$/i.test(name); }
function isPdf(name: string) { return /\.pdf$/i.test(name); }

function fmtDate(d: string) {
  return new Date(d).toLocaleDateString('nb-NO', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function leaseDuration(start: string, end: string | null) {
  const from = new Date(start);
  const to = end ? new Date(end) : new Date();
  const months = (to.getFullYear() - from.getFullYear()) * 12 + (to.getMonth() - from.getMonth());
  const years = Math.floor(months / 12);
  const rem = months % 12;
  if (months === 0) return '< 1 mnd';
  if (years === 0) return `${rem} mnd`;
  if (rem === 0) return `${years} år`;
  return `${years} år ${rem} mnd`;
}

const BLUE = '#0069E0';

type LeaseWithTenant = LeaseRow & { tenant_name: string; tenant_email: string };

type InvitationStatus = 'pending' | 'accepted' | 'expired';
type UnitWithInvite = UnitRow & { invite_status?: InvitationStatus };

const UNIT_FIELDS = [
  { key: 'unit_number', label: 'Enhetsnummer / leil.nr.', placeholder: '1A', keyboard: 'default' },
  { key: 'floor', label: 'Etasje (valgfritt)', placeholder: '2', keyboard: 'numeric' },
  { key: 'size_sqm', label: 'Størrelse m² (valgfritt)', placeholder: '65', keyboard: 'numeric' },
  { key: 'monthly_rent', label: 'Månedlig leie kr (valgfritt)', placeholder: '12500', keyboard: 'numeric' },
] as const;

export default function PropertyDetailScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user } = useAuthStore();
  const router = useRouter();

  const [property, setProperty] = useState<PropertyRow | null>(null);
  const [units, setUnits] = useState<UnitWithInvite[]>([]);
  const [loading, setLoading] = useState(true);

  const [showUnitModal, setShowUnitModal] = useState(false);
  const [editingUnit, setEditingUnit] = useState<UnitWithInvite | null>(null);
  const [savingUnit, setSavingUnit] = useState(false);
  const [unitForm, setUnitForm] = useState({ unit_number: '', floor: '', size_sqm: '', monthly_rent: '' });

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteUnit, setInviteUnit] = useState<UnitWithInvite | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [sendingInvite, setSendingInvite] = useState(false);

  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const [sendingBroadcast, setSendingBroadcast] = useState(false);

  // Property settings
  const [showPropertySettingsModal, setShowPropertySettingsModal] = useState(false);
  const [savingProperty, setSavingProperty] = useState(false);
  const [propertyForm, setPropertyForm] = useState({ address: '', city: '', postal_code: '', description: '' });

  // Unit settings
  const [showUnitSettingsModal, setShowUnitSettingsModal] = useState(false);
  const [settingsUnit, setSettingsUnit] = useState<UnitWithInvite | null>(null);

  // Leases
  const [leases, setLeases] = useState<LeaseWithTenant[]>([]);

  // Unit detail sheet
  const [selectedUnit, setSelectedUnit] = useState<UnitSheetData | null>(null);

  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyUnit, setHistoryUnit] = useState<UnitWithInvite | null>(null);
  const [endingLease, setEndingLease] = useState(false);

  // Documents
  const [showDocsModal, setShowDocsModal] = useState(false);
  const [docsUnitId, setDocsUnitId]       = useState('');
  const [docsUnitNum, setDocsUnitNum]     = useState('');

  // Expenses
  const [showExpensesModal2, setShowExpensesModal2] = useState(false);
  const [expUnitId, setExpUnitId]   = useState('');
  const [expUnitNum, setExpUnitNum] = useState('');

  // Enheten vi kom fra når vi åpnet dokumenter/utgifter fra enhetskortet,
  // slik at vi kan gå tilbake dit når den underliggende modalen lukkes.
  const [reopenUnitId, setReopenUnitId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    const [propRes, unitsRes] = await Promise.all([
      supabase.from('properties').select('*').eq('id', id).single(),
      supabase.from('units').select('*').eq('property_id', id).order('unit_number'),
    ]);
    if (propRes.data) setProperty(propRes.data as PropertyRow);
    if (unitsRes.data) {
      const unitList = unitsRes.data as UnitRow[];
      const unitIds = unitList.map(u => u.id);
      const [invitesRes, leasesRes] = await Promise.all([
        supabase.from('invitations').select('unit_id, status').in('unit_id', unitIds),
        supabase.from('leases').select(`*, users:tenant_id (full_name, email)`).in('unit_id', unitIds).order('started_at', { ascending: false }) as any,
      ]);
      setUnits(unitList.map(u => ({
        ...u,
        invite_status: invitesRes.data?.find((i: any) => i.unit_id === u.id)?.status as InvitationStatus | undefined,
      })));
      setLeases((leasesRes.data ?? []).map((l: any) => ({
        ...l,
        tenant_name: l.users?.full_name ?? 'Ukjent',
        tenant_email: l.users?.email ?? '',
      })));
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const handleEndLease = (unit: UnitWithInvite) => {
    const activeLease = leases.find(l => l.unit_id === unit.id && !l.ended_at);
    if (!activeLease) return;
    Alert.alert(
      'Avslutt leieforhold',
      `Er du sikker på at du vil avslutte leieforholdet med ${activeLease.tenant_name}?\n\nLeietaker mister tilgang til enheten umiddelbart.`,
      [
        { text: 'Avbryt', style: 'cancel' },
        { text: 'Avslutt leieforhold', style: 'destructive', onPress: async () => {
          setEndingLease(true);
          const today = new Date().toISOString().split('T')[0];
          await supabase.from('leases').update({ ended_at: today }).eq('id', activeLease.id);
          await supabase.from('units').update({ tenant_id: null, lease_start: null, lease_end: null }).eq('id', unit.id);
          await fetchData();
          setEndingLease(false);
          setShowUnitSettingsModal(false);
        }},
      ]
    );
  };

  const openAddModal = () => {
    setEditingUnit(null);
    setUnitForm({ unit_number: '', floor: '', size_sqm: '', monthly_rent: '' });
    setShowUnitModal(true);
  };

  const openEditModal = (unit: UnitWithInvite) => {
    setEditingUnit(unit);
    setUnitForm({
      unit_number: unit.unit_number,
      floor: unit.floor != null ? String(unit.floor) : '',
      size_sqm: unit.size_sqm != null ? String(unit.size_sqm) : '',
      monthly_rent: unit.monthly_rent != null ? String(unit.monthly_rent) : '',
    });
    setShowUnitModal(true);
  };

  const handleSaveUnit = async () => {
    if (!unitForm.unit_number.trim()) { Alert.alert('Feil', 'Enhetsnummer er påkrevd.'); return; }
    setSavingUnit(true);
    const payload = {
      unit_number: unitForm.unit_number.trim(),
      floor: unitForm.floor ? parseInt(unitForm.floor) : null,
      size_sqm: unitForm.size_sqm ? parseFloat(unitForm.size_sqm) : null,
      monthly_rent: unitForm.monthly_rent ? parseFloat(unitForm.monthly_rent) : null,
    };
    const { error } = editingUnit
      ? await supabase.from('units').update(payload).eq('id', editingUnit.id)
      : await supabase.from('units').insert({ ...payload, property_id: id, tenant_id: null, lease_start: null, lease_end: null });
    setSavingUnit(false);
    if (error) { Alert.alert('Feil', error.message); return; }
    setShowUnitModal(false);
    fetchData();
  };

  const handleDeleteUnit = (unit: UnitWithInvite) => {
    Alert.alert(
      'Slett enhet',
      `Er du sikker på at du vil slette Enhet ${unit.unit_number}? Dette kan ikke angres.`,
      [
        { text: 'Avbryt', style: 'cancel' },
        {
          text: 'Slett', style: 'destructive', onPress: async () => {
            const { error } = await supabase.from('units').delete().eq('id', unit.id);
            if (error) { Alert.alert('Feil', error.message); return; }
            fetchData();
          },
        },
      ]
    );
  };

  const handleSendInvite = async () => {
    if (!inviteEmail.trim() || !inviteEmail.includes('@')) { Alert.alert('Feil', 'Skriv inn en gyldig e-postadresse.'); return; }
    if (!inviteUnit) return;
    setSendingInvite(true);
    const token = String(Math.floor(100000 + Math.random() * 900000));
    const { error } = await supabase.from('invitations').insert({
      unit_id: inviteUnit.id, landlord_id: user!.id,
      email: inviteEmail.trim().toLowerCase(), token, status: 'pending',
      expires_at: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    });
    setSendingInvite(false);
    if (error) { Alert.alert('Feil', error.message); return; }
    await Clipboard.setStringAsync(token);
    Alert.alert('Invitasjonskode opprettet!', `Gi leietaker denne 6-sifrede koden:\n\n${token}\n\nKoden er kopiert til utklippstavlen og er gyldig i 7 dager.`, [{ text: 'OK' }]);
    setShowInviteModal(false);
    setInviteEmail('');
    setInviteUnit(null);
    fetchData();
  };

  const handleBroadcast = async () => {
    if (!broadcastText.trim()) { Alert.alert('Feil', 'Skriv inn en melding.'); return; }
    const activeUnits = units.filter(u => u.tenant_id);
    if (activeUnits.length === 0) {
      Alert.alert('Ingen leietakere', 'Det er ingen aktive leietakere å sende varsel til.'); return;
    }
    setSendingBroadcast(true);
    const { error } = await (supabase.from('announcements') as any).insert({
      property_id: id,
      landlord_id: user!.id,
      content: broadcastText.trim(),
    });
    setSendingBroadcast(false);
    if (error) { Alert.alert('Feil', error.message); return; }
    setShowBroadcastModal(false);
    setBroadcastText('');
    Alert.alert('Sendt!', `Varselet er publisert og vises på hjemskjermen til ${activeUnits.length} leietaker${activeUnits.length > 1 ? 'e' : ''}.`);
  };

  const handleDeleteProperty = () => {
    Alert.alert(
      'Slett eiendom',
      `Er du sikker på at du vil slette "${property?.address}"? Alle enheter og data knyttet til eiendommen slettes også. Dette kan ikke angres.`,
      [
        { text: 'Avbryt', style: 'cancel' },
        {
          text: 'Slett eiendom', style: 'destructive', onPress: async () => {
            const { error } = await supabase.from('properties').delete().eq('id', id);
            if (error) { Alert.alert('Feil', error.message); return; }
            setShowPropertySettingsModal(false);
            router.back();
          },
        },
      ]
    );
  };

  const handleSaveProperty = async () => {
    if (!propertyForm.address.trim() || !propertyForm.city.trim() || !propertyForm.postal_code.trim()) {
      Alert.alert('Feil', 'Adresse, by og postnummer er påkrevd.'); return;
    }
    setSavingProperty(true);
    const { error } = await supabase.from('properties').update({
      address: propertyForm.address.trim(),
      city: propertyForm.city.trim(),
      postal_code: propertyForm.postal_code.trim(),
      description: propertyForm.description.trim() || null,
    }).eq('id', id!);
    setSavingProperty(false);
    if (error) { Alert.alert('Feil', error.message); return; }
    await fetchData();
    setShowPropertySettingsModal(false);
  };

  const statusLabel = (status?: InvitationStatus) => {
    if (!status) return null;
    return { pending: { label: 'Invitert', color: '#F59E0B' }, accepted: { label: 'Aktiv leietaker', color: '#0FBF8A' }, expired: { label: 'Utløpt', color: '#EF4444' } }[status];
  };

  const openUnitDetail = useCallback((item: UnitWithInvite) => {
    const activeLease = leases.find(l => l.unit_id === item.id && !l.ended_at);
    const pastLeases  = leases.filter(l => l.unit_id === item.id && !!l.ended_at);
    setSelectedUnit({
      id: item.id,
      unit_number: item.unit_number,
      floor: item.floor,
      size_sqm: item.size_sqm,
      monthly_rent: item.monthly_rent,
      tenant_id: item.tenant_id,
      tenant_name: activeLease?.tenant_name,
      tenant_email: activeLease?.tenant_email,
      lease_started: activeLease?.started_at,
      invite_status: item.invite_status,
      has_past_leases: pastLeases.length > 0,
    });
  }, [leases]);

  const renderUnit = useCallback(({ item }: { item: UnitWithInvite }) => {
    const activeLease = leases.find(l => l.unit_id === item.id && !l.ended_at);
    return (
      <TouchableOpacity style={s.unitRow} onPress={() => openUnitDetail(item)} activeOpacity={0.7}>
        <Text style={s.unitNumber}>{item.unit_number}</Text>
        <View style={s.unitRowRight}>
          {activeLease ? (
            <View style={s.tenantDot} />
          ) : item.invite_status === 'pending' ? (
            <View style={[s.tenantDot, { backgroundColor: '#F59E0B' }]} />
          ) : null}
          {item.monthly_rent != null
            ? <Text style={s.unitRent}>{Number(item.monthly_rent).toLocaleString('nb-NO')} kr/mnd</Text>
            : <Text style={s.unitRentEmpty}>Ingen pris</Text>}
          <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
        </View>
      </TouchableOpacity>
    );
  }, [leases, openUnitDetail]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} color={BLUE} />;

  return (
    <SafeAreaView style={s.safe}>
      <View style={s.header}>
        <TouchableOpacity onPress={() => router.back()} style={s.back}>
          <Ionicons name="chevron-back" size={24} color={BLUE} />
        </TouchableOpacity>
        <View style={s.headerText}>
          <Text style={s.title} numberOfLines={1}>{property?.address}</Text>
          <Text style={s.subtitle}>{property?.postal_code} {property?.city}</Text>
        </View>
        <TouchableOpacity style={s.gearBtn} onPress={() => {
          setPropertyForm({
            address: property?.address ?? '',
            city: property?.city ?? '',
            postal_code: property?.postal_code ?? '',
            description: property?.description ?? '',
          });
          setShowPropertySettingsModal(true);
        }}>
          <Ionicons name="settings-outline" size={20} color="#9CA3AF" />
        </TouchableOpacity>
      </View>

      <FlatList
        data={units}
        keyExtractor={item => item.id}
        contentContainerStyle={s.list}
        ListHeaderComponent={
          <View style={s.sectionHeaderWrap}>
            <View style={s.sectionHeader}>
              <Text style={s.sectionTitle}>Enheter ({units.length})</Text>
              <TouchableOpacity style={s.addBtn} onPress={openAddModal}>
                <Text style={s.addBtnText}>+ Enhet</Text>
              </TouchableOpacity>
            </View>
            {units.some(u => u.tenant_id) && (
              <TouchableOpacity style={s.broadcastBtn} onPress={() => setShowBroadcastModal(true)}>
                <Ionicons name="megaphone-outline" size={16} color={BLUE} />
                <Text style={s.broadcastBtnText}>Send felles varsel til alle leietakere</Text>
              </TouchableOpacity>
            )}
          </View>
        }
        ListEmptyComponent={
          <View style={s.empty}>
            <Ionicons name="home-outline" size={40} color="#D1D5DB" />
            <Text style={s.emptyText}>Ingen enheter ennå. Legg til en enhet.</Text>
          </View>
        }
        renderItem={renderUnit}
      />

      {/* Add / Edit Unit Modal */}
      <Modal visible={showUnitModal} animationType="slide" presentationStyle="pageSheet">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={s.modal}>
            <View style={s.modalHeader}>
              <TouchableOpacity onPress={() => setShowUnitModal(false)}><Text style={s.cancel}>Avbryt</Text></TouchableOpacity>
              <Text style={s.modalTitle}>{editingUnit ? 'Rediger enhet' : 'Ny enhet'}</Text>
              <TouchableOpacity onPress={handleSaveUnit} disabled={savingUnit}>
                {savingUnit ? <ActivityIndicator color={BLUE} /> : <Text style={s.saveText}>Lagre</Text>}
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={s.modalBody}>
              {UNIT_FIELDS.map(f => (
                <View key={f.key} style={s.field}>
                  <Text style={s.label}>{f.label}</Text>
                  <TextInput style={s.input} placeholder={f.placeholder} placeholderTextColor="#9CA3AF"
                    keyboardType={f.keyboard as any}
                    value={unitForm[f.key]}
                    onChangeText={v => setUnitForm(prev => ({ ...prev, [f.key]: v }))} />
                </View>
              ))}
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Broadcast Modal */}
      <Modal visible={showBroadcastModal} animationType="slide" presentationStyle="pageSheet">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={s.modal}>
            <View style={s.modalHeader}>
              <TouchableOpacity onPress={() => { setShowBroadcastModal(false); setBroadcastText(''); }}>
                <Text style={s.cancel}>Avbryt</Text>
              </TouchableOpacity>
              <Text style={s.modalTitle}>Felles varsel</Text>
              <TouchableOpacity onPress={handleBroadcast} disabled={sendingBroadcast}>
                {sendingBroadcast ? <ActivityIndicator color={BLUE} /> : <Text style={s.saveText}>Send</Text>}
              </TouchableOpacity>
            </View>
            <View style={s.modalBody}>
              <View style={s.broadcastInfo}>
                <Ionicons name="megaphone-outline" size={20} color={BLUE} />
                <Text style={s.broadcastInfoText}>
                  Varselet vises øverst på hjemskjermen til alle {units.filter(u => u.tenant_id).length} leietakere på {property?.address}.
                </Text>
              </View>
              <View style={s.field}>
                <Text style={s.label}>Melding</Text>
                <TextInput
                  style={[s.input, { height: 140, textAlignVertical: 'top' }]}
                  placeholder="Eks: Det vil være stengt vann mandag 10. juni kl. 09–12 på grunn av rørarbeid."
                  placeholderTextColor="#9CA3AF"
                  multiline
                  autoFocus
                  value={broadcastText}
                  onChangeText={setBroadcastText}
                />
              </View>
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Unit detail sheet — opens when tapping a unit row */}
      <UnitDetailSheet
        unit={selectedUnit}
        onClose={() => setSelectedUnit(null)}
        onRefresh={fetchData}
        onOpenDocs={(id, num) => { setReopenUnitId(id); setDocsUnitId(id); setDocsUnitNum(num); setShowDocsModal(true); }}
        onOpenExpenses={(id, num) => { setReopenUnitId(id); setExpUnitId(id); setExpUnitNum(num); setShowExpensesModal2(true); }}
      />

      {/* Docs modal */}
      <DocsModal
        visible={showDocsModal}
        onClose={() => {
          setShowDocsModal(false);
          const unit = units.find(u => u.id === reopenUnitId);
          setReopenUnitId(null);
          if (unit) setTimeout(() => openUnitDetail(unit), 350);
        }}
        unitId={docsUnitId}
        unitNumber={docsUnitNum}
      />

      {/* Expenses modal */}
      <ExpensesModal
        visible={showExpensesModal2}
        onClose={() => {
          setShowExpensesModal2(false);
          const unit = units.find(u => u.id === reopenUnitId);
          setReopenUnitId(null);
          if (unit) setTimeout(() => openUnitDetail(unit), 350);
        }}
        unitId={expUnitId}
        unitNumber={expUnitNum}
      />

      {/* Unit Settings Modal */}
      <Modal visible={showUnitSettingsModal} animationType="slide" presentationStyle="pageSheet">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={s.modal}>
            <View style={s.modalHeader}>
              <TouchableOpacity onPress={() => setShowUnitSettingsModal(false)}><Text style={s.cancel}>Avbryt</Text></TouchableOpacity>
              <Text style={s.modalTitle}>Enhet {settingsUnit?.unit_number}</Text>
              <TouchableOpacity onPress={async () => {
                if (!unitForm.unit_number.trim()) { Alert.alert('Feil', 'Enhetsnummer er påkrevd.'); return; }
                setSavingUnit(true);
                const payload = {
                  unit_number: unitForm.unit_number.trim(),
                  floor: unitForm.floor ? parseInt(unitForm.floor) : null,
                  size_sqm: unitForm.size_sqm ? parseFloat(unitForm.size_sqm) : null,
                  monthly_rent: unitForm.monthly_rent ? parseFloat(unitForm.monthly_rent) : null,
                };
                const { error } = await supabase.from('units').update(payload).eq('id', settingsUnit!.id);
                setSavingUnit(false);
                if (error) { Alert.alert('Feil', error.message); return; }
                setShowUnitSettingsModal(false);
                fetchData();
              }} disabled={savingUnit}>
                {savingUnit ? <ActivityIndicator color={BLUE} /> : <Text style={s.saveText}>Lagre</Text>}
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={s.modalBody}>
              {UNIT_FIELDS.map(f => (
                <View key={f.key} style={s.field}>
                  <Text style={s.label}>{f.label}</Text>
                  <TextInput
                    style={s.input}
                    placeholder={f.placeholder}
                    placeholderTextColor="#9CA3AF"
                    keyboardType={f.keyboard as any}
                    value={unitForm[f.key]}
                    onChangeText={v => setUnitForm(prev => ({ ...prev, [f.key]: v }))}
                  />
                </View>
              ))}

              <View style={s.dangerZone}>
                {settingsUnit && leases.find(l => l.unit_id === settingsUnit.id && !l.ended_at) && (
                  <>
                    <TouchableOpacity style={[s.deleteBtn, { borderColor: '#FCD34D', backgroundColor: '#FFFBEB' }]} onPress={() => handleEndLease(settingsUnit)} disabled={endingLease}>
                      {endingLease ? <ActivityIndicator size="small" color="#D97706" /> : <Ionicons name="exit-outline" size={18} color="#D97706" />}
                      <Text style={[s.deleteBtnText, { color: '#D97706' }]}>Avslutt leieforhold</Text>
                    </TouchableOpacity>
                    <Text style={s.dangerNote}>Leietaker mister tilgang umiddelbart. Historikk og rapporter beholdes.</Text>
                  </>
                )}
                <TouchableOpacity style={s.deleteBtn} onPress={() => {
                  Alert.alert(
                    'Slett enhet',
                    `Er du sikker på at du vil slette Enhet ${settingsUnit?.unit_number}? Alle data knyttet til enheten slettes permanent.`,
                    [
                      { text: 'Avbryt', style: 'cancel' },
                      { text: 'Slett enhet', style: 'destructive', onPress: async () => {
                        const { error } = await supabase.from('units').delete().eq('id', settingsUnit!.id);
                        if (error) { Alert.alert('Feil', error.message); return; }
                        setShowUnitSettingsModal(false);
                        fetchData();
                      }},
                    ]
                  );
                }}>
                  <Ionicons name="trash-outline" size={18} color="#EF4444" />
                  <Text style={s.deleteBtnText}>Slett enhet</Text>
                </TouchableOpacity>
                <Text style={s.dangerNote}>Dette sletter enheten og alle tilknyttede meldinger, feilmeldinger og utgifter permanent.</Text>
              </View>
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>


      {/* Property Settings Modal */}
      <Modal visible={showPropertySettingsModal} animationType="slide" presentationStyle="pageSheet">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={s.modal}>
            <View style={s.modalHeader}>
              <TouchableOpacity onPress={() => setShowPropertySettingsModal(false)}><Text style={s.cancel}>Avbryt</Text></TouchableOpacity>
              <Text style={s.modalTitle}>Innstillinger</Text>
              <TouchableOpacity onPress={handleSaveProperty} disabled={savingProperty}>
                {savingProperty ? <ActivityIndicator color={BLUE} /> : <Text style={s.saveText}>Lagre</Text>}
              </TouchableOpacity>
            </View>
            <ScrollView contentContainerStyle={s.modalBody}>
              {[
                { key: 'address', label: 'Adresse', placeholder: 'Storgata 1' },
                { key: 'city', label: 'By', placeholder: 'Oslo' },
                { key: 'postal_code', label: 'Postnummer', placeholder: '0182' },
                { key: 'description', label: 'Beskrivelse (valgfritt)', placeholder: 'Eks: Leilighetsbygg fra 2005' },
              ].map(f => (
                <View key={f.key} style={s.field}>
                  <Text style={s.label}>{f.label}</Text>
                  <TextInput
                    style={s.input}
                    placeholder={f.placeholder}
                    placeholderTextColor="#9CA3AF"
                    value={propertyForm[f.key as keyof typeof propertyForm]}
                    onChangeText={v => setPropertyForm(p => ({ ...p, [f.key]: v }))}
                  />
                </View>
              ))}

              {/* Destructive zone */}
              <View style={s.dangerZone}>

                <TouchableOpacity style={s.deleteBtn} onPress={handleDeleteProperty}>
                  <Ionicons name="trash-outline" size={18} color="#EF4444" />
                  <Text style={s.deleteBtnText}>Slett eiendom</Text>
                </TouchableOpacity>
                <Text style={s.dangerNote}>Dette sletter eiendommen og alle tilknyttede enheter, meldinger og data permanent.</Text>
              </View>
            </ScrollView>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>

      {/* Lease History Modal */}
      <Modal visible={showHistoryModal} animationType="slide" presentationStyle="pageSheet">
        <SafeAreaView style={s.modal}>
          <View style={s.modalHeader}>
            <TouchableOpacity onPress={() => { setShowHistoryModal(false); setHistoryUnit(null); }}>
              <Text style={s.cancel}>Lukk</Text>
            </TouchableOpacity>
            <Text style={s.modalTitle}>Leiehistorikk – Enhet {historyUnit?.unit_number}</Text>
            <View style={{ width: 40 }} />
          </View>
          <ScrollView contentContainerStyle={s.modalBody}>
            {leases.filter(l => l.unit_id === historyUnit?.id).map((lease, idx) => {
              const isActive = !lease.ended_at;
              return (
                <View key={lease.id} style={[s.leaseCard, isActive && s.leaseCardActive]}>
                  <View style={s.leaseCardHeader}>
                    <View style={s.leaseTenantRow}>
                      <Ionicons name="person-circle-outline" size={20} color={isActive ? '#0FBF8A' : '#6B7280'} />
                      <Text style={[s.leaseTenantName, isActive && { color: '#065F46' }]}>{lease.tenant_name}</Text>
                      {isActive && <View style={s.activeChip}><Text style={s.activeChipText}>Aktiv</Text></View>}
                    </View>
                    <Text style={s.leaseDuration}>{leaseDuration(lease.started_at, lease.ended_at)}</Text>
                  </View>
                  <Text style={s.leasePeriod}>
                    {fmtDate(lease.started_at)} – {lease.ended_at ? fmtDate(lease.ended_at) : 'nå'}
                  </Text>
                  <Text style={s.leaseTenantEmail}>{lease.tenant_email}</Text>
                </View>
              );
            })}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Invite Modal */}
      <Modal visible={showInviteModal} animationType="slide" presentationStyle="pageSheet">
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <SafeAreaView style={s.modal}>
            <View style={s.modalHeader}>
              <TouchableOpacity onPress={() => { setShowInviteModal(false); setInviteEmail(''); }}><Text style={s.cancel}>Avbryt</Text></TouchableOpacity>
              <Text style={s.modalTitle}>Inviter leietaker</Text>
              <TouchableOpacity onPress={handleSendInvite} disabled={sendingInvite}>
                {sendingInvite ? <ActivityIndicator color={BLUE} /> : <Text style={s.saveText}>Send</Text>}
              </TouchableOpacity>
            </View>
            <View style={s.modalBody}>
              <Text style={s.inviteInfo}>Enhet: {inviteUnit?.unit_number}</Text>
              <View style={s.field}>
                <Text style={s.label}>Leietakers e-postadresse</Text>
                <TextInput style={s.input} placeholder="leietaker@epost.no" placeholderTextColor="#9CA3AF"
                  keyboardType="email-address" autoCapitalize="none" autoFocus
                  value={inviteEmail} onChangeText={setInviteEmail} />
              </View>
              <Text style={s.inviteNote}>Leietakeren må registrere seg med denne e-postadressen og bruke invitasjonslenken for å koble seg til enheten.</Text>
            </View>
          </SafeAreaView>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F5F7FA' },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 12, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E5E7EB', gap: 8 },
  back: { padding: 4 },
  gearBtn: { padding: 8, borderRadius: 10, backgroundColor: '#F5F7FA' },
  dangerZone: { marginTop: 16, borderWidth: 1, borderColor: '#FECACA', borderRadius: 16, padding: 16, gap: 12, backgroundColor: '#FEF2F2' },
  dangerTitle: { fontSize: 13, fontWeight: '600', color: '#EF4444', letterSpacing: 0.5 },
  deleteBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: '#FECACA', borderRadius: 12, padding: 14 },
  deleteBtnText: { color: '#EF4444', fontWeight: '600', fontSize: 15 },
  dangerNote: { fontSize: 12, color: '#9CA3AF', lineHeight: 18 },
  headerText: { flex: 1 },
  title: { fontSize: 18, fontWeight: '700', color: '#0B2142' },
  subtitle: { fontSize: 13, color: '#6B7280' },
  list: { padding: 20, gap: 12 },
  sectionHeaderWrap: { gap: 10, marginBottom: 4 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  sectionTitle: { fontSize: 17, fontWeight: '600', color: '#0B2142' },
  broadcastBtn: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#E3EFFC', borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 },
  broadcastBtnText: { color: BLUE, fontSize: 14, fontWeight: '500', flex: 1 },
  broadcastInfo: { flexDirection: 'row', alignItems: 'flex-start', gap: 10, backgroundColor: '#E3EFFC', borderRadius: 12, padding: 14 },
  broadcastInfoText: { color: BLUE, fontSize: 14, flex: 1, lineHeight: 20 },
  addBtn: { backgroundColor: BLUE, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  addBtnText: { color: '#fff', fontWeight: '600', fontSize: 14 },
  unitCard: { backgroundColor: '#fff', borderRadius: 16, padding: 16, shadowColor: '#000', shadowOpacity: 0.05, shadowRadius: 8, elevation: 2 },
  unitRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', borderRadius: 14, paddingHorizontal: 18, paddingVertical: 16, shadowColor: '#000', shadowOpacity: 0.04, shadowRadius: 6, elevation: 1 },
  unitRowRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  unitInfo: { flex: 1, gap: 4 },
  unitNumber: { fontSize: 17, fontWeight: '700', color: '#0B2142' },
  unitRent: { fontSize: 14, color: '#6B7280', fontWeight: '500' },
  unitRentEmpty: { fontSize: 14, color: '#C4C9D4', fontStyle: 'italic' },
  tenantDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#0FBF8A' },
  unitDetail: { fontSize: 13, color: '#6B7280' },
  badge: { alignSelf: 'flex-start', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { fontSize: 12, fontWeight: '600' },
  unitActions: { flexDirection: 'row', gap: 4 },
  iconBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: '#F5F7FA', alignItems: 'center', justifyContent: 'center' },
  iconBtnActive: { backgroundColor: '#E3EFFC' },
  expandedActions: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  empty: { alignItems: 'center', paddingVertical: 40, gap: 12 },
  emptyText: { color: '#6B7280', textAlign: 'center', fontSize: 14 },
  modal: { flex: 1, backgroundColor: '#fff' },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingVertical: 16, borderBottomWidth: 1, borderBottomColor: '#E5E7EB' },
  modalTitle: { fontSize: 17, fontWeight: '600', color: '#0B2142' },
  cancel: { color: '#6B7280', fontSize: 16 },
  saveText: { color: BLUE, fontSize: 16, fontWeight: '600' },
  modalBody: { padding: 20, gap: 16 },
  field: { gap: 6 },
  label: { fontSize: 14, fontWeight: '500', color: '#0B2142' },
  input: { borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 13, fontSize: 16, color: '#0B2142', backgroundColor: '#F5F7FA' },
  inviteInfo: { fontSize: 15, fontWeight: '500', color: '#0B2142', marginBottom: 4 },
  inviteNote: { fontSize: 13, color: '#6B7280', lineHeight: 19 },
  expenseSummary: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#E3EFFC', borderRadius: 14, padding: 16, marginBottom: 4 },
  expenseSummaryLabel: { fontSize: 14, color: '#0069E0', fontWeight: '500' },
  expenseSummaryAmount: { fontSize: 20, fontWeight: '700', color: '#0069E0' },
  expenseCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#F9FAFB', borderRadius: 14, padding: 14, gap: 12, borderWidth: 1, borderColor: '#E5E7EB' },
  expenseCatIcon: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  expenseInfo: { flex: 1, gap: 2 },
  expenseDesc: { fontSize: 14, fontWeight: '500', color: '#0B2142' },
  expenseMeta: { fontSize: 12, color: '#6B7280' },
  expenseRight: { alignItems: 'flex-end', gap: 6 },
  expenseAmount: { fontSize: 15, fontWeight: '700', color: '#0B2142' },
  dateBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderColor: '#BFDBFE', borderRadius: 12, paddingHorizontal: 16, paddingVertical: 13, backgroundColor: '#E3EFFC' },
  dateBtnText: { fontSize: 15, color: BLUE, fontWeight: '500' },
  dateCloseBtn: { alignItems: 'center', paddingVertical: 10, borderTopWidth: 1, borderTopColor: '#E5E7EB', marginTop: 4 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.4)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 20, paddingBottom: 40, gap: 4 },
  sheetHandle: { width: 40, height: 4, backgroundColor: '#E5E7EB', borderRadius: 2, alignSelf: 'center', marginBottom: 12 },
  sheetTitle: { fontSize: 17, fontWeight: '700', color: '#0B2142', marginBottom: 4 },
  sheetFile: { fontSize: 13, color: '#6B7280', marginBottom: 12 },
  catList: { gap: 8 },
  catRow: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#F9FAFB', borderRadius: 14, padding: 14 },
  catIcon: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  catLabel: { flex: 1, fontSize: 15, fontWeight: '500', color: '#0B2142' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', alignItems: 'center', justifyContent: 'center' },
  previewImg: { width: '95%', height: '80%' },
  closePreview: { position: 'absolute', top: 56, right: 20 },
  catGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  catBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderColor: '#E5E7EB', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8, backgroundColor: '#F5F7FA' },
  catBtnText: { fontSize: 13, color: '#6B7280' },
  // Tenant / lease styles
  activeTenantRow: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 },
  activeTenantName: { fontSize: 13, fontWeight: '600', color: '#065F46' },
  activeTenantSince: { fontSize: 12, color: '#6B7280' },
  leaseCard: { backgroundColor: '#F9FAFB', borderRadius: 14, padding: 16, gap: 5, borderWidth: 1, borderColor: '#E5E7EB' },
  leaseCardActive: { backgroundColor: '#ECFDF5', borderColor: '#6EE7B7' },
  leaseCardHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  leaseTenantRow: { flexDirection: 'row', alignItems: 'center', gap: 7, flex: 1 },
  leaseTenantName: { fontSize: 15, fontWeight: '600', color: '#0B2142' },
  leaseDuration: { fontSize: 13, fontWeight: '600', color: '#6B7280' },
  leasePeriod: { fontSize: 13, color: '#6B7280' },
  leaseTenantEmail: { fontSize: 12, color: '#9CA3AF' },
  activeChip: { backgroundColor: '#0FBF8A', borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  activeChipText: { fontSize: 11, fontWeight: '700', color: '#fff' },
});
