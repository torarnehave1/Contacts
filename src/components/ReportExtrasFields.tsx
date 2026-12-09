import { asksClosing, hasResearch, needsGuess, type CmsSamtale, type ReportExtras, type ResearchChoice } from '../lib/coaching';

interface Props {
  samtale: CmsSamtale;
  value: ReportExtras;
  onChange: (patch: Partial<ReportExtras>) => void;
  disabled?: boolean;
}

const CHOICE_LABEL: Record<string, string> = {
  'Ikke sendt': 'Ikke sendt',
  Sendt: 'Sendt',
  BekreftetAvDeltaker: 'Bekreftet av deltaker',
  BekreftetAvMentor: 'Bekreftet av mentor',
};

const pill = (active: boolean) =>
  `px-3 py-1.5 rounded-lg border text-xs font-medium ${active ? 'bg-[#4F46E5] border-[#4F46E5] text-white' : 'bg-white border-[#E5E7EB] text-[#374151] hover:bg-[#F9FAFB]'} disabled:opacity-50`;

function ResearchSelect({ label, current, value, onChange, disabled }: {
  label: string; current: string; value: ResearchChoice; onChange: (v: ResearchChoice) => void; disabled?: boolean;
}) {
  const locked = current === 'BekreftetAvMentor';
  return (
    <label className="text-xs font-semibold text-[#6B7280]">
      {label}: <span className="font-normal">{CHOICE_LABEL[current] ?? current}</span>
      {!locked && (
        <select
          value={value}
          onChange={e => onChange(e.target.value as ResearchChoice)}
          disabled={disabled}
          className="mt-1 w-full px-3 py-2 rounded-xl border border-[#E5E7EB] bg-white text-sm font-normal text-[#111827]"
        >
          <option value="">Ingen endring</option>
          <option value="onsker_ikke">Ønsker ikke</option>
          <option value="Sendt">Sendt</option>
          <option value="BekreftetAvMentor">Bekreftet av mentor</option>
        </select>
      )}
    </label>
  );
}

/** The parts of the CMS report form beyond status/utfall/notater (avslutning, research, referanse, formidling). */
export function ReportExtrasFields({ samtale, value, onChange, disabled }: Props) {
  const p = samtale.pamelding;
  const asks = asksClosing(samtale);
  const research = hasResearch(samtale);
  return (
    <div className="mt-3 space-y-3">
      {p && (
        <p className="text-xs text-[#6B7280]">
          {p.program} · {p.status}
          {p.sluttdato ? ` · slutt ${p.sluttdato}` : ''}
          {p.siste_periode ? ' · siste 14 dager før slutt' : ''}
        </p>
      )}

      {asks && (
        <div>
          <div className="text-xs font-semibold text-[#6B7280] mb-1">Er dette avslutningssamtalen?</div>
          <div className="flex gap-2">
            <button type="button" disabled={disabled} onClick={() => onChange({ avslutning: true })} className={pill(value.avslutning === true)}>Ja</button>
            <button type="button" disabled={disabled} onClick={() => onChange({ avslutning: false, gjetting: null, forskningEtter: '' })} className={pill(value.avslutning === false)}>Nei</button>
          </div>
          {value.avslutning === true && (
            p?.gjetting_stjerner != null ? (
              <p className="mt-2 text-xs text-[#6B7280]">Lagret gjetting: {p.gjetting_stjerner}★ (endres ikke av en ny rapport).</p>
            ) : (
              <label className="mt-2 block text-xs font-semibold text-[#6B7280]">
                Gjetting: hvor mange stjerner gir deltakeren? {needsGuess(samtale, value) && !value.gjetting && <span className="text-rose-600 font-normal">påkrevd</span>}
                <select
                  value={value.gjetting ?? ''}
                  onChange={e => onChange({ gjetting: e.target.value ? Number(e.target.value) : null })}
                  disabled={disabled}
                  className="mt-1 w-full sm:w-40 px-3 py-2 rounded-xl border border-[#E5E7EB] bg-white text-sm font-normal text-[#111827]"
                >
                  <option value="">Velg</option>
                  {[1, 2, 3, 4, 5].map(n => <option key={n} value={n}>{n} ★</option>)}
                </select>
              </label>
            )
          )}
        </div>
      )}

      {research && p && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <ResearchSelect label="FØR-skjema" current={p.forskning.for} value={value.forskningFor} onChange={v => onChange({ forskningFor: v })} disabled={disabled} />
          {value.avslutning === true && (
            <ResearchSelect label="ETTER-skjema" current={p.forskning.etter} value={value.forskningEtter} onChange={v => onChange({ forskningEtter: v })} disabled={disabled} />
          )}
        </div>
      )}

      <div className="space-y-2">
        <label className="flex items-center gap-2 text-sm text-[#374151]">
          <input type="checkbox" checked={value.spurtReferanse} disabled={disabled} onChange={e => onChange({ spurtReferanse: e.target.checked })} />
          Spurt om referanse
        </label>
        {value.spurtReferanse && (
          <input value={value.referanseNotat} disabled={disabled} onChange={e => onChange({ referanseNotat: e.target.value })} placeholder="Notat om referanse (valgfritt)" className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-sm" />
        )}
        <label className="flex items-center gap-2 text-sm text-[#374151]">
          <input type="checkbox" checked={value.spurtFormidling} disabled={disabled} onChange={e => onChange({ spurtFormidling: e.target.checked })} />
          Spurt om formidling og fordypning
        </label>
        {value.spurtFormidling && (
          <input value={value.formidlingNotat} disabled={disabled} onChange={e => onChange({ formidlingNotat: e.target.value })} placeholder="Notat om formidling (valgfritt)" className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] text-sm" />
        )}
      </div>
    </div>
  );
}
