import { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { Contact } from '../types';
import {
  endreDeltaker, fetchSamtaler, fetchUndervisere, KreverAvklaring, needsClearance, pameldingerForContact,
  type EndreHva, type EndreResult, type Pamelding, type Underviser,
} from '../lib/coaching';

type Enrol = Pamelding & { id: number };

const ACTIONS: { hva: EndreHva; label: string }[] = [
  { hva: 'pause', label: 'Sett på pause' },
  { hva: 'utvid', label: 'Utvid tiden' },
  { hva: 'bytt', label: 'Bytt underviser' },
  { hva: 'forskning', label: 'Send forskningsskjema' },
  { hva: 'velkomst', label: 'Send velkomst-e-post på nytt' },
  { hva: 'avmeld', label: 'Meld av' },
];

const MAX_BEGRUNNELSE = 1000;
const needsReason = (h: EndreHva) => h === 'pause' || h === 'utvid' || h === 'bytt' || h === 'avmeld';

const field = 'mt-1 w-full px-3 py-2 rounded-xl border border-[#E5E7EB] bg-white text-sm font-normal text-[#111827]';

interface Props {
  contact: Contact;
  onClose: () => void;
}

export function EndreDeltakerModal({ contact, onClose }: Props) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [enrols, setEnrols] = useState<Enrol[]>([]);
  const [undervisere, setUndervisere] = useState<Underviser[]>([]);
  const [enrolId, setEnrolId] = useState<number | null>(null);
  const [hva, setHva] = useState<EndreHva | null>(null);

  const [begrunnelse, setBegrunnelse] = useState('');
  const [fra, setFra] = useState('');
  const [til, setTil] = useState('');
  const [sluttdato, setSluttdato] = useState('');
  const [underviserId, setUnderviserId] = useState('');
  const [avklart, setAvklart] = useState<'' | '1' | '0'>('');
  const [serverAsksClearance, setServerAsksClearance] = useState(false);
  const [ack, setAck] = useState(false);

  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ hva: EndreHva; res: EndreResult } | null>(null);

  const load = async (keepSelection?: number | null) => {
    setLoading(true);
    setLoadError(null);
    try {
      const [samtaler, teachers] = await Promise.all([fetchSamtaler(), fetchUndervisere()]);
      const list = pameldingerForContact(samtaler, contact).map(x => x.pamelding);
      setEnrols(list);
      setUndervisere(teachers);
      setEnrolId(prev => {
        const want = keepSelection ?? prev;
        return want !== null && want !== undefined && list.some(e => e.id === want) ? want : (list[0]?.id ?? null);
      });
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Kunne ikke hente påmeldinger fra CMS.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { void load(null); }, []);

  const enrol = enrols.find(e => e.id === enrolId) ?? null;
  const researchProgram = enrol?.program === 'Enkel endring';
  const unsubscribed = enrol?.status === 'Avmeldt';

  const resetForm = () => {
    setBegrunnelse(''); setFra(''); setTil(''); setSluttdato(''); setUnderviserId('');
    setAvklart(''); setServerAsksClearance(false); setAck(false); setError(null);
  };
  const pick = (h: EndreHva) => { resetForm(); setResult(null); setHva(h); };

  const clearanceNeeded = useMemo(
    () => (hva ? serverAsksClearance || needsClearance(hva, { fra, til, sluttdato, nåværendeSluttdato: enrol?.sluttdato }) : false),
    [hva, serverAsksClearance, fra, til, sluttdato, enrol?.sluttdato],
  );

  const sendsMail = hva === 'forskning' || hva === 'velkomst';
  const mustAck = sendsMail || hva === 'avmeld';

  const validate = (): string | null => {
    if (!enrol || !hva) return 'Velg påmelding og handling.';
    if (needsReason(hva) && !begrunnelse.trim()) return 'Skriv en kort begrunnelse.';
    if (begrunnelse.length > MAX_BEGRUNNELSE) return `Begrunnelsen er for lang (maks ${MAX_BEGRUNNELSE} tegn).`;
    if (hva === 'pause') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(fra)) return 'Velg første dag i pausen.';
      if (til && til < fra) return 'Siste dag i pausen kan ikke være før første dag.';
    }
    if (hva === 'utvid') {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(sluttdato)) return 'Velg ny sluttdato.';
      if (enrol.sluttdato && sluttdato <= enrol.sluttdato) return `Ny sluttdato må være senere enn ${enrol.sluttdato}.`;
    }
    if (hva === 'bytt') {
      if (!underviserId) return 'Velg ny underviser.';
      const t = undervisere.find(u => String(u.id) === underviserId);
      if (t && enrol.underviser && t.navn === enrol.underviser) return 'Valgt underviser er allerede hovedunderviser.';
    }
    if ((hva === 'forskning' || hva === 'velkomst') && !researchProgram) return 'Gjelder bare Enkel endring.';
    if (hva === 'avmeld' && unsubscribed) return 'Påmeldingen er allerede Avmeldt.';
    if (clearanceNeeded && !avklart) return 'Velg om dette er avklart med Heine.';
    if (mustAck && !ack) return 'Bekreft at du forstår hva som skjer.';
    return null;
  };
  const blocked = validate();

  const summary = (): string[] => {
    if (!enrol || !hva) return [];
    const rows = [`Deltaker: ${contact.fullName} · ${enrol.program} (#${enrol.id})`];
    if (hva === 'pause') rows.push(`Pause fra ${fra || '?'}${til ? ` til ${til}` : ' uten sluttdato'}.${til ? ' Sluttdatoen flyttes like mange dager.' : ''}`);
    if (hva === 'utvid') rows.push(`Ny sluttdato: ${sluttdato || '?'} (nå ${enrol.sluttdato ?? 'ingen'}). En ferdig påmelding blir aktiv igjen hvis datoen ikke har passert.`);
    if (hva === 'bytt') rows.push(`Ny hovedunderviser: ${undervisere.find(u => String(u.id) === underviserId)?.navn ?? '?'} (nå ${enrol.underviser ?? 'ukjent'}). ActiveCampaign får både ny og gammel underviser.`);
    if (hva === 'forskning') rows.push('Sender spørreskjema på e-post fra deg til deltakeren, med personlig lenke. CMS velger FØR eller ETTER. Et utfylt skjema sendes ikke på nytt.');
    if (hva === 'velkomst') rows.push('Sender velkomst-e-posten på nytt fra ActiveCampaign til deltakeren, med kopi til deg. Krever aktiveringsnøkkel på påmeldingen.');
    if (hva === 'avmeld') rows.push('Setter påmeldingen til Avmeldt.');
    if (needsReason(hva)) rows.push(`Begrunnelse: «${begrunnelse.trim()}»`);
    if (clearanceNeeded && avklart) rows.push(avklart === '1' ? 'Avklart med Heine — gjøres med en gang.' : 'IKKE avklart — sendes til Heine for godkjenning og gjøres først når han godkjenner.');
    return rows;
  };

  const submit = async () => {
    const err = validate();
    if (err || !enrol || !hva) { setError(err); return; }
    setSending(true);
    setError(null);
    try {
      const res = await endreDeltaker({
        deltakerId: enrol.id,
        hva,
        begrunnelse: needsReason(hva) ? begrunnelse.trim() : undefined,
        fra: hva === 'pause' ? fra : undefined,
        til: hva === 'pause' && til ? til : undefined,
        sluttdato: hva === 'utvid' ? sluttdato : undefined,
        underviserId: hva === 'bytt' ? Number(underviserId) : undefined,
        avklart: clearanceNeeded && avklart ? (avklart === '1' ? 1 : 0) : undefined,
      });
      setResult({ hva, res });
      setHva(null);
      resetForm();
      await load(enrol.id);
    } catch (e) {
      if (e instanceof KreverAvklaring) {
        setServerAsksClearance(true);
        setError(`${e.message} Velg om dette er avklart med Heine og send på nytt. Ingenting er endret.`);
      } else {
        setError(e instanceof Error ? e.message : 'Endringen feilet.');
      }
    } finally {
      setSending(false);
    }
  };

  const resultText = (): string | null => {
    if (!result) return null;
    const { hva: h, res } = result;
    if (res.kind === 'godkjenning') return `Sendt til Heine for godkjenning (forespørsel ${res.foresporselId || '—'}). Ingenting er endret før han godkjenner.`;
    const parts: string[] = [];
    if (res.sluttdato) parts.push(`ny sluttdato ${res.sluttdato}`);
    if (res.underviser) parts.push(`hovedunderviser ${res.underviser}`);
    if (res.skjema) parts.push(`${res.skjema === 'for' ? 'FØR' : 'ETTER'}-skjema sendt`);
    if (res.epost) parts.push(`e-post til ${res.epost}`);
    return `${ACTIONS.find(a => a.hva === h)?.label ?? h}: utført${parts.length ? ' — ' + parts.join(', ') : ''}.`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
      <div className="fixed inset-0 bg-black/50" onClick={() => !sending && onClose()} />
      <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto p-6 max-sm:rounded-b-none max-sm:max-h-[92dvh]">
        <div className="flex items-start justify-between">
          <div>
            <h3 className="text-lg font-bold text-[#111827]">Endre deltaker — {contact.fullName}</h3>
            <p className="text-xs text-[#6B7280]">Samme som «Endre deltaker» i CMS-et. Du står som den som gjorde endringen. Endringene går til ActiveCampaign, og e-poster til deltakeren sendes som vanlig.</p>
          </div>
          <button type="button" onClick={onClose} disabled={sending} className="p-2 rounded-lg hover:bg-[#F3F4F6] text-[#6B7280] disabled:opacity-50" aria-label="Lukk"><X size={18} /></button>
        </div>

        {loading && <p className="mt-4 text-sm text-[#6B7280]">Henter påmelding fra CMS…</p>}
        {loadError && <p className="mt-4 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{loadError}</p>}
        {!loading && !loadError && enrols.length === 0 && (
          <p className="mt-4 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-3">
            Fant ingen påmelding i CMS med e-post ({contact.emails.map(e => e.value).filter(Boolean).join(', ') || 'ingen e-post'}). Bare påmeldinger der du er hovedunderviser eller har hatt en 1-1 vises.
          </p>
        )}

        {enrols.length > 1 && (
          <label className="mt-4 block text-xs font-semibold text-[#6B7280]">Påmelding
            <select value={enrolId ?? ''} onChange={e => { setEnrolId(Number(e.target.value)); setHva(null); resetForm(); setResult(null); }} className={field}>
              {enrols.map(e => <option key={e.id} value={e.id}>#{e.id} · {e.program} · {e.status} · {e.startdato ?? '?'} – {e.sluttdato ?? '?'}</option>)}
            </select>
          </label>
        )}

        {enrol && (
          <div className="mt-4 rounded-2xl border border-[#E5E7EB] bg-[#F9FAFB] p-4 text-sm space-y-1">
            <div className="font-semibold text-[#111827]">{enrol.program} <span className="font-normal text-[#6B7280]">#{enrol.id}</span></div>
            <div>Status: <span className="font-medium">{enrol.status}</span>{enrol.pause ? ` (pause ${enrol.pause.fra} – ${enrol.pause.til ?? 'ingen slutt'}${enrol.pause.begrunnelse ? `: «${enrol.pause.begrunnelse}»` : ''})` : ''}</div>
            <div>Periode: {enrol.startdato ?? '?'} – {enrol.sluttdato ?? '?'} · Hovedunderviser: {enrol.underviser ?? 'ukjent'}</div>
            <div>Forskning: FØR {enrol.forskning.for} · ETTER {enrol.forskning.etter}</div>
          </div>
        )}

        {enrol && (
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 gap-2">
            {ACTIONS.map(a => {
              const off = (a.hva === 'avmeld' && unsubscribed) || ((a.hva === 'forskning' || a.hva === 'velkomst') && !researchProgram);
              return (
                <button
                  key={a.hva}
                  type="button"
                  disabled={sending || off}
                  title={off ? (a.hva === 'avmeld' ? 'Påmeldingen er allerede Avmeldt' : 'Gjelder bare Enkel endring') : undefined}
                  onClick={() => pick(a.hva)}
                  className={`px-3 py-2 rounded-xl border text-xs font-medium text-left disabled:opacity-40 ${hva === a.hva ? 'bg-[#4F46E5] border-[#4F46E5] text-white' : a.hva === 'avmeld' ? 'border-rose-300 text-rose-700 hover:bg-rose-50' : 'border-[#E5E7EB] text-[#374151] hover:bg-[#F9FAFB]'}`}
                >
                  {a.label}
                </button>
              );
            })}
          </div>
        )}

        {enrol && unsubscribed && <p className="mt-2 text-xs text-[#6B7280]">Påmeldingen er Avmeldt — CMS-et avviser endringer på den.</p>}

        {enrol && hva && (
          <div className="mt-4 space-y-3">
            {hva === 'pause' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs font-semibold text-[#6B7280]">Første dag i pausen<input type="date" value={fra} onChange={e => setFra(e.target.value)} className={field} /></label>
                <label className="text-xs font-semibold text-[#6B7280]">Siste dag (valgfri)<input type="date" value={til} onChange={e => setTil(e.target.value)} className={field} /></label>
              </div>
            )}
            {hva === 'utvid' && (
              <label className="block text-xs font-semibold text-[#6B7280]">Ny sluttdato (nå {enrol.sluttdato ?? 'ingen'})<input type="date" value={sluttdato} onChange={e => setSluttdato(e.target.value)} className={field} /></label>
            )}
            {hva === 'bytt' && (
              <label className="block text-xs font-semibold text-[#6B7280]">Ny hovedunderviser (nå {enrol.underviser ?? 'ukjent'})
                <select value={underviserId} onChange={e => setUnderviserId(e.target.value)} className={field}>
                  <option value="">Velg underviser</option>
                  {undervisere.map(u => <option key={u.id} value={u.id}>{u.navn}</option>)}
                </select>
              </label>
            )}
            {needsReason(hva) && (
              <label className="block text-xs font-semibold text-[#6B7280]">Begrunnelse ({begrunnelse.length}/{MAX_BEGRUNNELSE})
                <textarea value={begrunnelse} onChange={e => setBegrunnelse(e.target.value)} maxLength={MAX_BEGRUNNELSE} className={`${field} min-h-[70px]`} />
              </label>
            )}
            {clearanceNeeded && (
              <fieldset className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                <legend className="px-1 font-semibold">Mer enn to uker ekstra tid må være avklart med Heine</legend>
                <label className="flex items-start gap-2"><input type="radio" name="avklart" checked={avklart === '1'} onChange={() => setAvklart('1')} className="mt-0.5" />Avklart med Heine — endringen gjøres med en gang.</label>
                <label className="flex items-start gap-2"><input type="radio" name="avklart" checked={avklart === '0'} onChange={() => setAvklart('0')} className="mt-0.5" />Ikke avklart — endringen sendes til Heine for godkjenning og gjøres først når han godkjenner.</label>
                <p className="text-amber-800">Kortere endringer gjøres med en gang uansett.</p>
              </fieldset>
            )}

            <div className="rounded-xl border border-[#E5E7EB] bg-white p-3 text-sm space-y-1">
              <div className="text-xs font-semibold text-[#6B7280]">Dette sendes til live CMS</div>
              {summary().map((r, i) => <div key={i}>{r}</div>)}
            </div>

            {mustAck && (
              <label className={`flex items-start gap-2 text-xs ${hva === 'avmeld' ? 'text-rose-800' : 'text-[#374151]'}`}>
                <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} className="mt-0.5" />
                {hva === 'avmeld' ? `Jeg bekrefter at ${contact.fullName} meldes av ${enrol.program}.` : `Jeg bekrefter at en e-post sendes til deltakeren nå.`}
              </label>
            )}
          </div>
        )}

        {error && <p className="mt-3 text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{error}</p>}
        {result && <p className="mt-3 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3">{resultText()}</p>}

        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={sending} className="px-4 py-2 rounded-xl border border-[#E5E7EB] text-sm font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-50">{result ? 'Lukk' : 'Avbryt'}</button>
          {enrol && hva && (
            <button
              type="button"
              onClick={submit}
              disabled={sending || Boolean(blocked)}
              title={blocked ?? undefined}
              className={`px-4 py-2 rounded-xl text-white text-sm font-medium disabled:opacity-50 ${hva === 'avmeld' ? 'bg-rose-600 hover:bg-rose-700' : 'bg-[#059669] hover:bg-[#047857]'}`}
            >
              {sending ? 'Sender…' : 'Bekreft og send'}
            </button>
          )}
        </div>
        {enrol && hva && blocked && <p className="mt-2 text-right text-xs text-[#6B7280]">{blocked}</p>}
      </div>
    </div>
  );
}
