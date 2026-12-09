import type { Contact } from '../types';
import { getApiToken } from './auth';

const COACHING_BASE = 'https://api.vegvisr.org/coaching';

export interface Pamelding {
  id?: number;
  program: string;
  underviser?: string;
  status: string;
  startdato: string | null;
  sluttdato: string | null;
  siste_periode: boolean;
  pause: { fra: string; til: string | null; begrunnelse: string } | null;
  videomoduler_aktivert: string | null;
  gruppesamtaler: { antall: number; siste: string | null };
  stjerner: number | null;
  gjetting_stjerner: number | null;
  forskning: { svar: string | null; for: string; etter: string };
}

export interface CmsSamtale {
  id: number;
  gcal_event_id: string | null;
  dato: string;
  tidspunkt: string | null;
  type: string;
  status: string;
  utfall: string | null;
  notater: string | null;
  kontakt_navn: string;
  kontakt_epost: string;
  pamelding?: Pamelding | null;
}

export type ResearchChoice = '' | 'onsker_ikke' | 'Sendt' | 'BekreftetAvMentor';

/** What the CMS report form asks besides status/utfall/notater (vegvisr-api.md, 2026-12-09). */
export interface ReportExtras {
  avslutning: boolean | null; // null = the "Er dette avslutningssamtalen?" question is not answered
  gjetting: number | null;
  forskningFor: ResearchChoice;
  forskningEtter: ResearchChoice;
  spurtReferanse: boolean;
  referanseNotat: string;
  spurtFormidling: boolean;
  formidlingNotat: string;
}

export const emptyExtras = (): ReportExtras => ({
  avslutning: null,
  gjetting: null,
  forskningFor: '',
  forskningEtter: '',
  spurtReferanse: false,
  referanseNotat: '',
  spurtFormidling: false,
  formidlingNotat: '',
});

export interface ReportPayload {
  status: 'Gjennomført' | 'Avlyst' | 'Ikke møtt';
  utfall: string | null;
  notater: string;
  dato: string;
  extras?: ReportExtras;
}

// meeting quality -> CMS status/utfall (agreed 2026-06-17, confirmed 2026-10-06)
const QUALITY_MAP: Record<number, { status: ReportPayload['status']; utfall: string | null }> = {
  0: { status: 'Ikke møtt', utfall: null },
  5: { status: 'Avlyst', utfall: null },
  1: { status: 'Gjennomført', utfall: 'Rådføring' },
  2: { status: 'Gjennomført', utfall: 'Håndterbart' },
  3: { status: 'Gjennomført', utfall: 'OK' },
  4: { status: 'Gjennomført', utfall: 'Feiring/Gjennombrudd' },
  6: { status: 'Gjennomført', utfall: 'Krise' },
};

/** Status/utfall for a meeting-quality value, or null when unmapped. */
export function mapQuality(q: number | null | undefined): { status: ReportPayload['status']; utfall: string | null } | null {
  if (q === null || q === undefined) return null;
  return QUALITY_MAP[q] ?? null;
}

/** Build the CMS report from the contact's report fields, or return why it cannot be sent. */
export function buildReport(contact: Contact): { report: ReportPayload } | { error: string } {
  if (contact.meetingQuality === null || contact.meetingQuality === undefined) {
    return { error: 'Meeting quality er ikke satt.' };
  }
  const mapped = QUALITY_MAP[contact.meetingQuality];
  if (!mapped) return { error: `Meeting quality ${contact.meetingQuality} har ingen CMS-status.` };
  const dato = (contact.reminderSentAt || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dato)) return { error: 'Reminder sent (møtedato) er ikke satt.' };
  const notater = (contact.criticalNote || '').trim();
  if (!notater) return { error: 'Critical note er tom — CMS krever notater.' };
  return { report: { status: mapped.status, utfall: mapped.utfall, notater, dato } };
}

// ── closing conversation / research rules (CMS: "Er dette avslutningssamtalen?") ──

/** The CMS asks the closing-conversation question in the last 14 days before the end date, or when type is avslutning. */
export const asksClosing = (s: CmsSamtale): boolean => s.type === 'avslutning' || Boolean(s.pamelding?.siste_periode);

/** A closing conversation needs the teacher's star guess unless the enrolment already has one. */
export const needsGuess = (s: CmsSamtale, x: ReportExtras): boolean => x.avslutning === true && s.pamelding?.gjetting_stjerner == null;

/** Research forms are only offered on Enkel endring enrolments. */
export const hasResearch = (s: CmsSamtale): boolean => s.pamelding?.program === 'Enkel endring';

/** Why the extras block a send, or null. Mirrors the CMS form. */
export function validateExtras(s: CmsSamtale, x: ReportExtras): string | null {
  if (asksClosing(s) && x.avslutning === null) return 'Svar på «Er dette avslutningssamtalen?» (Ja/Nei).';
  if (needsGuess(s, x) && !(x.gjetting && x.gjetting >= 1 && x.gjetting <= 5)) return 'Velg gjetting på stjerner (1–5) for avslutningssamtalen.';
  return null;
}

const RESEARCH_LABEL: Record<string, string> = { onsker_ikke: 'ønsker ikke', Sendt: 'sendt', BekreftetAvMentor: 'bekreftet av mentor' };

/** One-line summary of the extras for previews and the contact log; '' when nothing beyond the basics. */
export function extrasSummary(s: CmsSamtale, x: ReportExtras): string {
  const parts: string[] = [];
  if (x.avslutning === true) parts.push(`avslutningssamtale${needsGuess(s, x) ? ` (gjetting ${x.gjetting}★)` : ''}`);
  if (x.avslutning === false) parts.push('ikke avslutningssamtale');
  if (hasResearch(s) && x.forskningFor) parts.push(`FØR-skjema: ${RESEARCH_LABEL[x.forskningFor]}`);
  if (hasResearch(s) && x.avslutning === true && x.forskningEtter) parts.push(`ETTER-skjema: ${RESEARCH_LABEL[x.forskningEtter]}`);
  if (x.spurtReferanse) parts.push('spurt om referanse');
  if (x.spurtFormidling) parts.push('spurt om formidling');
  return parts.join(', ');
}

// coaching-report-worker requires the signed-in user's token and checks it against its own
// sender list (2026-10-21) — before that the route was open to anyone who knew the URL.
function authHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = getApiToken();
  if (!token) throw new Error('Ikke innlogget — logg inn på nytt for å bruke CMS-rapportering.');
  return { ...extra, 'X-API-Token': token };
}

async function parseJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text) as Record<string, unknown>;
  } catch {
    const kind = text.includes('sgcaptcha') ? 'captcha-sperre' : `HTTP ${res.status}`;
    throw new Error(`CMS svarte ikke med JSON (${kind}).`);
  }
}

/** Read-only: all samtaler for the coach. */
export async function fetchSamtaler(status?: string): Promise<CmsSamtale[]> {
  const res = await fetch(`${COACHING_BASE}/samtaler${status ? `?status=${encodeURIComponent(status)}` : ''}`, {
    headers: authHeaders(),
  });
  const data = await parseJson(res);
  if (!res.ok || data.ok !== true || !Array.isArray(data.samtaler)) {
    throw new Error(String(data.feil || `Kunne ikke hente samtaler (HTTP ${res.status}).`));
  }
  return data.samtaler as CmsSamtale[];
}

/** Samtaler for the contact's e-mail addresses on the given date. */
export function matchSamtaler(samtaler: CmsSamtale[], contact: Contact, dato: string): CmsSamtale[] {
  const emails = new Set(contact.emails.map(e => e.value.trim().toLowerCase()).filter(Boolean));
  return samtaler.filter(s => s.dato === dato && emails.has((s.kontakt_epost || '').trim().toLowerCase()));
}

export interface SendResult {
  coachingId: number;
  forskning?: { forskning_ja?: string; forskning_for?: string; forskning_etter?: string };
  info?: string;
}

/** The form body the CMS expects for vegvisr_send_rapport. */
export function buildRapportBody(coachingId: number, report: ReportPayload, samtale?: CmsSamtale): Record<string, string | number> {
  const body: Record<string, string | number> = {
    coaching_id: coachingId,
    status: report.status,
    notater: report.notater,
  };
  if (report.utfall) body.utfall = report.utfall;
  const x = report.extras;
  if (x) {
    if (x.avslutning !== null) {
      body.er_avslutning = x.avslutning ? 1 : 0;
      if (x.avslutning && samtale && needsGuess(samtale, x) && x.gjetting) body.gjetting_stjerner = x.gjetting;
    }
    if (x.forskningFor) body.forskning_for = x.forskningFor;
    if (x.avslutning === true && x.forskningEtter) body.forskning_etter = x.forskningEtter;
    if (x.spurtReferanse) {
      body.spurt_om_referanse = 1;
      if (x.referanseNotat.trim()) body.referanse_notat = x.referanseNotat.trim();
    }
    if (x.spurtFormidling) {
      body.spurt_om_formidling = 1;
      if (x.formidlingNotat.trim()) body.formidling_notat = x.formidlingNotat.trim();
    }
  }
  return body;
}

/** LIVE WRITE: persists the report in the CMS and the customer's kontaktlogg. */
export async function sendRapport(coachingId: number, report: ReportPayload, samtale?: CmsSamtale): Promise<SendResult> {
  const res = await fetch(`${COACHING_BASE}/rapport`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(buildRapportBody(coachingId, report, samtale)),
  });
  const data = await parseJson(res);
  if (res.status === 200 && data.ok === true) {
    return {
      coachingId: Number(data.coaching_id),
      forskning: (data.forskning as SendResult['forskning']) ?? undefined,
      info: typeof data.info === 'string' ? data.info : undefined,
    };
  }
  if (res.status === 202) {
    throw new Error('Samtalen ble ikke funnet i CMS (HTTP 202) — ingenting er lagret som rapport.');
  }
  throw new Error(String(data.feil || `Sending feilet (HTTP ${res.status}).`));
}

// ── Endre deltaker (vegvisr_endre_deltaker / vegvisr_hent_undervisere, 2026-12-09) ──

export interface Underviser {
  id: number;
  navn: string;
}

export type EndreHva = 'pause' | 'utvid' | 'bytt' | 'forskning' | 'velkomst' | 'avmeld';

export interface EndreParams {
  deltakerId: number;
  hva: EndreHva;
  begrunnelse?: string;
  fra?: string;
  til?: string;
  sluttdato?: string;
  underviserId?: number;
  avklart?: 0 | 1;
}

export type EndreResult =
  | { kind: 'ok'; sluttdato?: string; underviser?: string; skjema?: string; epost?: string }
  | { kind: 'godkjenning'; foresporselId: string };

/** The CMS answered 400 krever_avklaring: nothing changed, the user must say cleared (1) or not (0). */
export class KreverAvklaring extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'KreverAvklaring';
  }
}

/** Read-only: active teachers, needed for "bytt underviser". */
export async function fetchUndervisere(): Promise<Underviser[]> {
  const res = await fetch(`${COACHING_BASE}/undervisere`, { headers: authHeaders() });
  const data = await parseJson(res);
  if (!res.ok || data.ok !== true || !Array.isArray(data.undervisere)) {
    throw new Error(String(data.feil || `Kunne ikke hente undervisere (HTTP ${res.status}).`));
  }
  return data.undervisere as Underviser[];
}

/** Whole days from a to b (YYYY-MM-DD), b - a. */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}

/**
 * More than two weeks of extra time must be cleared with Heine (pause > 14 days, pause without end date,
 * extension > 14 days). The threshold is applied one day early so an off-by-one never skips the question;
 * shorter changes ignore `avklart` in the CMS, so asking is harmless.
 */
export function needsClearance(hva: EndreHva, v: { fra?: string; til?: string; sluttdato?: string; nåværendeSluttdato?: string | null }): boolean {
  if (hva === 'pause') return !v.til || (Boolean(v.fra) && daysBetween(v.fra as string, v.til) >= 13);
  if (hva === 'utvid') return Boolean(v.sluttdato && v.nåværendeSluttdato) && daysBetween(v.nåværendeSluttdato as string, v.sluttdato as string) >= 13;
  return false;
}

/** LIVE WRITE on a participant. forskning/velkomst e-mail the participant; avmeld unsubscribes. */
export async function endreDeltaker(p: EndreParams): Promise<EndreResult> {
  const body: Record<string, string | number> = { deltaker_id: p.deltakerId, hva: p.hva };
  if (p.begrunnelse) body.begrunnelse = p.begrunnelse;
  if (p.fra) body.fra = p.fra;
  if (p.til) body.til = p.til;
  if (p.sluttdato) body.sluttdato = p.sluttdato;
  if (p.underviserId !== undefined) body.underviser_id = p.underviserId;
  if (p.avklart !== undefined) body.avklart = p.avklart;
  const res = await fetch(`${COACHING_BASE}/endre-deltaker`, {
    method: 'POST',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  });
  const data = await parseJson(res);
  if (res.status === 200 && data.ok === true) {
    if (data.til_godkjenning === true) return { kind: 'godkjenning', foresporselId: String(data.foresporsel_id ?? '') };
    return {
      kind: 'ok',
      sluttdato: typeof data.sluttdato === 'string' ? data.sluttdato : undefined,
      underviser: typeof data.underviser === 'string' ? data.underviser : undefined,
      skjema: typeof data.skjema === 'string' ? data.skjema : undefined,
      epost: typeof data.epost === 'string' ? data.epost : undefined,
    };
  }
  if (res.status === 400 && data.krever_avklaring === true) throw new KreverAvklaring(String(data.feil || 'Endringen må avklares med Heine.'));
  if (res.status === 409) throw new Error('Funksjonen «Endre deltaker» er ikke slått på i CMS-et ennå (HTTP 409).');
  if (res.status === 404) throw new Error(String(data.feil || 'Påmeldingen finnes ikke eller er ikke din (HTTP 404).'));
  throw new Error(String(data.feil || `Endringen feilet (HTTP ${res.status}).`));
}

/** Distinct enrolments for a contact, newest samtale first, taken from the samtale list. */
export function pameldingerForContact(samtaler: CmsSamtale[], contact: Contact): { pamelding: Pamelding & { id: number }; sisteDato: string }[] {
  const emails = new Set(contact.emails.map(e => e.value.trim().toLowerCase()).filter(Boolean));
  const byId = new Map<number, { pamelding: Pamelding & { id: number }; sisteDato: string }>();
  for (const s of samtaler) {
    if (!s.pamelding || typeof s.pamelding.id !== 'number') continue;
    if (!emails.has((s.kontakt_epost || '').trim().toLowerCase())) continue;
    const prev = byId.get(s.pamelding.id);
    if (!prev || s.dato > prev.sisteDato) byId.set(s.pamelding.id, { pamelding: s.pamelding as Pamelding & { id: number }, sisteDato: s.dato });
  }
  return [...byId.values()].sort((a, b) => b.sisteDato.localeCompare(a.sisteDato));
}
