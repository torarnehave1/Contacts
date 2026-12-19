import React, { useState, useMemo, useRef, useEffect, useContext, createContext, ChangeEvent } from 'react';
import {
  Search,
  Plus,
  Upload,
  User,
  Mail,
  Phone,
  MapPin,
  Briefcase,
  Globe,
  Trash2,
  Filter,
  X,
  ChevronRight,
  ExternalLink,
  Calendar,
  FileText,
  Menu,
  MoreVertical,
  Check,
  Tag,
  MessageSquare,
  StickyNote,
  Clock,
  Mic,
  MicOff,
  Send,
  Video,
  UserPlus,
  Users,
  BarChart3,
  ChevronLeft,
  Pencil,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import CalendarSyncModal from './components/CalendarSyncModal';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import { AuthBar, EcosystemNav } from 'vegvisr-ui-kit';
import { Contact, ContactLog, SmsTemplate, EmailTemplate } from './types';
import { parseContactsCSV } from './utils/csvParser';
import { parseICalFile, findContactByEmail, extractLabelsFromEventName, getMatchingContactIds, type ParsedEvent } from './utils/icalParser';
import { readStoredUser, getApiToken, type AuthUser } from './lib/auth';
import { listSlugs, updateSlugAllowedEmails, mergeEmails, type RealtimeSlug } from './lib/realtimeSlugs';
import { drizzleHeaders, importContacts, listContactWorlds, worldTableId, worldOf, type WorldChoice, type ImportProgress, type ContactsFeature } from './lib/drizzle';
import { ensureContactsTable, loadContacts, bulkInsertContacts, deleteContact, deleteAllContacts, updateContact, mutateContactLabels, computeUpdatedLabels, cleanContactLabel, ensureContactLogTable, addContactLog, getContactLogs, deleteContactLog, checkEventUidExists, getAllContactLogs, ensureSmsTemplatesTable, getSmsTemplates, saveSmsTemplate, deleteSmsTemplate, ensureEmailTemplatesTable, getEmailTemplates } from './lib/drizzle';
import EmailModal from './components/EmailModal';
import BuildPill from './components/BuildPill';
import { buildReport, emptyExtras, extrasSummary, fetchSamtaler, matchSamtaler, sendRapport, validateExtras, type CmsSamtale, type ReportExtras, type ReportPayload } from './lib/coaching';
import { ReportExtrasFields } from './components/ReportExtrasFields';
import { PendingReportsModal } from './components/PendingReportsModal';
import { EndreDeltakerModal } from './components/EndreDeltakerModal';
import { RegisterUserModal } from './components/RegisterUserModal';
import { AnalyticsView } from './components/AnalyticsView';
import { DayView } from './components/DayView';
import { Login } from './components/Login';
import ImpersonationBar from './components/ImpersonationBar';
import { useWorldBrand } from './lib/branding';

const MAGIC_BASE = 'https://cookie.vegvisr.org';
const DASHBOARD_BASE = 'https://dashboard.vegvisr.org';

const AuthContext = createContext<AuthUser | null>(null);

function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// ─── Auth wrapper ────────────────────────────────────────────────────────────

const MOBILE_QUERY = '(max-width: 767px)';

/** True on phone-width screens (below Tailwind's md breakpoint). */
function useIsMobile() {
  const [isMobile, setIsMobile] = useState(() => typeof window !== 'undefined' && window.matchMedia(MOBILE_QUERY).matches);
  useEffect(() => {
    const mq = window.matchMedia(MOBILE_QUERY);
    const onChange = () => setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

function AuthGate({ children }: { children: React.ReactNode }) {
  const worldBrand = useWorldBrand();
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authStatus, setAuthStatus] = useState<'checking' | 'authed' | 'anonymous'>('checking');

  const setAuthCookie = (token: string) => {
    if (!token) return;
    const isVegvisr = window.location.hostname.endsWith('vegvisr.org');
    const domain = isVegvisr ? '; Domain=.vegvisr.org' : '';
    const maxAge = 60 * 60 * 24 * 30;
    document.cookie = `vegvisr_token=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAge}; SameSite=Lax; Secure${domain}`;
  };

  const persistUser = (user: {
    email: string;
    role: string;
    user_id: string | null;
    emailVerificationToken: string | null;
    oauth_id?: string | null;
  }) => {
    const payload = {
      email: user.email,
      role: user.role,
      user_id: user.user_id,
      oauth_id: user.oauth_id || user.user_id || null,
      emailVerificationToken: user.emailVerificationToken,
    };
    localStorage.setItem('user', JSON.stringify(payload));
    if (user.emailVerificationToken) setAuthCookie(user.emailVerificationToken);
    sessionStorage.setItem('email_session_verified', '1');
    setAuthUser({
      userId: payload.user_id || payload.oauth_id || '',
      email: payload.email,
      role: payload.role || null,
    });
  };

  const fetchUserContext = async (targetEmail: string) => {
    const roleRes = await fetch(`${DASHBOARD_BASE}/get-role?email=${encodeURIComponent(targetEmail)}`);
    if (!roleRes.ok) throw new Error(`User role unavailable (status: ${roleRes.status})`);
    const roleData = await roleRes.json();
    if (!roleData?.role) throw new Error('Unable to retrieve user role.');
    const userDataRes = await fetch(`${DASHBOARD_BASE}/userdata?email=${encodeURIComponent(targetEmail)}`);
    if (!userDataRes.ok) throw new Error(`Unable to fetch user data (status: ${userDataRes.status})`);
    const userData = await userDataRes.json();
    return {
      email: targetEmail,
      role: roleData.role,
      user_id: userData.user_id,
      emailVerificationToken: userData.emailVerificationToken,
      oauth_id: userData.oauth_id,
    };
  };

  const verifyMagicToken = async (token: string) => {
    const res = await fetch(`${MAGIC_BASE}/login/magic/verify?token=${encodeURIComponent(token)}`);
    const data = await res.json();
    if (!res.ok || !data.success || !data.email) throw new Error(data.error || 'Invalid or expired magic link.');
    try {
      const userContext = await fetchUserContext(data.email);
      persistUser(userContext);
    } catch {
      persistUser({ email: data.email, role: 'user', user_id: data.email, emailVerificationToken: null });
    }
  };

  const clearAuthCookie = () => {
    const base = 'vegvisr_token=; Path=/; Max-Age=0; SameSite=Lax; Secure';
    document.cookie = base;
    if (window.location.hostname.endsWith('vegvisr.org')) {
      document.cookie = `${base}; Domain=.vegvisr.org`;
    }
  };

  const handleLogout = () => {
    try {
      localStorage.removeItem('user');
      localStorage.removeItem('originalUser'); // a log-out ends any «Login as» too
      sessionStorage.removeItem('email_session_verified');
    } catch { /* ignore */ }
    clearAuthCookie();
    setAuthUser(null);
    setAuthStatus('anonymous');
  };

  useEffect(() => {
    const url = new URL(window.location.href);
    const magic = url.searchParams.get('magic');
    if (!magic) return;
    setAuthStatus('checking');
    verifyMagicToken(magic)
      .then(() => {
        url.searchParams.delete('magic');
        window.history.replaceState({}, '', url.toString());
        setAuthStatus('authed');
      })
      .catch(() => setAuthStatus('anonymous'));
  }, []);

  useEffect(() => {
    let isMounted = true;
    const stored = readStoredUser();
    if (stored && isMounted) {
      setAuthUser(stored);
      setAuthStatus('authed');
    } else if (isMounted) {
      setAuthStatus('anonymous');
    }
    return () => { isMounted = false; };
  }, []);

  if (authStatus === 'authed') {
    return (
      <AuthContext.Provider value={authUser}>
        <div className="flex flex-col h-screen h-[100dvh]">
          {/* Phones: only the signed-in user and Log out */}
          <div className="md:hidden flex-shrink-0 border-b border-slate-800 bg-slate-900 px-3 h-12 flex items-center gap-3">
            <span className="flex-1 min-w-0 truncate text-xs text-white/70">{authUser?.email}</span>
            <button
              type="button"
              onClick={handleLogout}
              className="h-9 px-4 rounded-full border border-white/20 bg-white/10 text-xs font-semibold text-white/80 hover:bg-white/20 flex-shrink-0"
            >
              Log out
            </button>
          </div>
          <div className="hidden md:flex flex-shrink-0 border-b border-slate-800 bg-slate-900 px-4 py-2 items-center justify-between">
            {worldBrand ? <span /> : <EcosystemNav />}
            <AuthBar
              userEmail={authUser?.email}
              badgeLabel="Vegvisr"
              signInLabel="Sign in"
              logoutLabel="Log out"
              onLogout={handleLogout}
            />
          </div>
          <ImpersonationBar />
          {children}
        </div>
      </AuthContext.Provider>
    );
  }

  if (authStatus === 'anonymous') {
    return <Login />;
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.25),_transparent_55%),radial-gradient(circle_at_bottom,_rgba(139,92,246,0.25),_transparent_55%)]" />
      <div className="relative px-8 py-6 flex flex-col min-h-screen">
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <img src="https://favicons.vegvisr.org/favicons/1781969399455-1-1781969469003-180x180.png" alt="Contacts" className="w-10 h-10 rounded-xl" />
            <span className="text-xl font-bold tracking-tight">Contacts</span>
          </div>
          <AuthBar
            userEmail={authUser?.email}
            badgeLabel="Vegvisr"
            signInLabel="Sign in"
            logoutLabel="Log out"
            onLogout={handleLogout}
          />
        </header>

        <EcosystemNav className="mt-4" />

        {authStatus === 'checking' && (
          <div className="mt-10 rounded-2xl border border-white/10 bg-white/5 px-6 py-4 text-sm text-white/70">
            Checking session...
          </div>
        )}
      </div>
    </div>
  );
}

// ─── Main contacts app ───────────────────────────────────────────────────────

function ContactsApp() {
  const worldBrand = useWorldBrand();
  const authUser = useContext(AuthContext);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [tableId, setTableId] = useState<string | null>(null);
  const [dbLoading, setDbLoading] = useState(true);
  const [dbError, setDbError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedContactId, setSelectedContactId] = useState<string | null>(null);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importing, setImporting] = useState(false);
  const [activeLabel, setActiveLabel] = useState<string | null>(null);
  const isMobile = useIsMobile();
  // On phones the sidebar is an overlay drawer, closed until the menu button is tapped.
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => typeof window === 'undefined' || !window.matchMedia(MOBILE_QUERY).matches);
  const [error, setError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [labelPickerOpen, setLabelPickerOpen] = useState(false);
  const [removeLabelPickerOpen, setRemoveLabelPickerOpen] = useState(false);
  const [newLabelInput, setNewLabelInput] = useState('');
  const [labelActionLoading, setLabelActionLoading] = useState(false);
  const [contactLabelPopoverOpen, setContactLabelPopoverOpen] = useState(false);
  const [contactLabelInput, setContactLabelInput] = useState('');
  const [editLabelInput, setEditLabelInput] = useState('');
  const [labelModal, setLabelModal] = useState<{ mode: 'rename' | 'delete'; label: string } | null>(null);
  const [renameLabelInput, setRenameLabelInput] = useState('');

  // Analytics state
  const [activeView, setActiveView] = useState<'contacts' | 'analytics' | 'calendar' | 'reports'>('contacts');
  const [allLogs, setAllLogs] = useState<ContactLog[]>([]);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsLoaded, setAnalyticsLoaded] = useState(false);
  const [reportSort, setReportSort] = useState<{ key: 'name' | 'lastMeeting' | 'meetingQuality' | 'reminderSentAt' | 'noMeetingThreeWeeks' | 'noBookingAfterReminder'; direction: 'asc' | 'desc' }>({ key: 'lastMeeting', direction: 'desc' });
  const [reportSavingContactId, setReportSavingContactId] = useState<string | null>(null);
  const [reportSend, setReportSend] = useState<{
    contact: Contact;
    report: ReportPayload | null;
    samtaler: CmsSamtale[];
    loading: boolean;
    sending: boolean;
    error: string | null;
    done: { coachingId: number } | null;
    extras: ReportExtras;
  } | null>(null);
  const [lastReportLog, setLastReportLog] = useState<ContactLog | null>(null);
  const [pendingReports, setPendingReports] = useState<{ emails?: string[] } | null>(null);
  const [endreDeltakerContact, setEndreDeltakerContact] = useState<Contact | null>(null);

  // Interaction log state
  const [logTableId, setLogTableId] = useState<string | null>(null);
  const [isLogModalOpen, setIsLogModalOpen] = useState(false);
  const [isLogHistoryOpen, setIsLogHistoryOpen] = useState(false);
  const [logContact, setLogContact] = useState<Contact | null>(null);
  const [logType, setLogType] = useState('');
  const [logNotes, setLogNotes] = useState('');
  const [logSubmitting, setLogSubmitting] = useState(false);
  const [contactLogs, setContactLogs] = useState<ContactLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(false);
  const [upcomingEvents, setUpcomingEvents] = useState<ContactLog[]>([]);

  // SMS state
  const [isSmsModalOpen, setIsSmsModalOpen] = useState(false);
  const [smsContact, setSmsContact] = useState<Contact | null>(null);
  const [smsPhoneNumber, setSmsPhoneNumber] = useState('');
  const [smsMessage, setSmsMessage] = useState('');
  const [smsSubmitting, setSmsSubmitting] = useState(false);
  const [smsError, setSmsError] = useState<string | null>(null);
  const [smsSuccess, setSmsSuccess] = useState(false);

  // Bulk SMS state (send to multiple selected contacts)
  const [isBulkSmsOpen, setIsBulkSmsOpen] = useState(false);
  const [bulkSmsMessage, setBulkSmsMessage] = useState('');
  const [bulkSmsSubmitting, setBulkSmsSubmitting] = useState(false);
  const [bulkSmsError, setBulkSmsError] = useState<string | null>(null);
  const [bulkSmsProgress, setBulkSmsProgress] = useState({ current: 0, total: 0 });
  const [bulkSmsResult, setBulkSmsResult] = useState<{ sent: number; failed: { name: string; reason: string }[] } | null>(null);

  // RealTime slug state (add contact emails to a room slug's approved list)
  const [isSlugModalOpen, setIsSlugModalOpen] = useState(false);
  const [slugEmails, setSlugEmails] = useState<string[]>([]); // emails to add
  const [slugs, setSlugs] = useState<RealtimeSlug[]>([]);
  const [slugsLoading, setSlugsLoading] = useState(false);
  const [slugsError, setSlugsError] = useState<string | null>(null);
  const [selectedSlugId, setSelectedSlugId] = useState<string>('');
  const [slugSubmitting, setSlugSubmitting] = useState(false);
  const [slugResult, setSlugResult] = useState<{ slug: string; added: number; alreadyPresent: number } | null>(null);

  // SMS templates state
  const [smsTemplatesTableId, setSmsTemplatesTableId] = useState<string | null>(null);
  const [smsTemplates, setSmsTemplates] = useState<SmsTemplate[]>([]);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [templateName, setTemplateName] = useState('');

  // E-mail state
  const [emailContact, setEmailContact] = useState<Contact | null>(null);
  const [emailTemplatesTableId, setEmailTemplatesTableId] = useState<string | null>(null);
  const [emailTemplates, setEmailTemplates] = useState<EmailTemplate[]>([]);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [recordingUrl, setRecordingUrl] = useState<string | null>(null); // R2 URL after upload

  // Edit contact state
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [editingContact, setEditingContact] = useState<Contact | null>(null);

  // Add contact state
  const [isAddContactOpen, setIsAddContactOpen] = useState(false);
  const [addContactForm, setAddContactForm] = useState({ fullName: '', email: '', phone: '' });
  const [addContactLoading, setAddContactLoading] = useState(false);

  // iCal import state
  const [isICalImportOpen, setIsICalImportOpen] = useState(false);

  // Google Calendar sync state
  const [isCalSyncOpen, setIsCalSyncOpen] = useState(false);
  const [icalEvents, setICalEvents] = useState<ParsedEvent[]>([]);
  const [icalLoading, setICalLoading] = useState(false);
  const [icalError, setICalError] = useState<string | null>(null);
  const [selectedEventsToImport, setSelectedEventsToImport] = useState<Set<string>>(new Set());
  const [icalImportCancelled, setICalImportCancelled] = useState(false);
  const [icalImportProgress, setICalImportProgress] = useState({ current: 0, total: 0 });
  const [recordingStatus, setRecordingStatus] = useState('');
  const [uploading, setUploading] = useState(false);
  const [transcribingLogId, setTranscribingLogId] = useState<string | null>(null);
  const [expandedLogIds, setExpandedLogIds] = useState<Set<string>>(new Set());

  // Recently used contacts — persisted to localStorage
  const [recentContacts, setRecentContacts] = useState<Record<string, number>>(() => {
    try { return JSON.parse(localStorage.getItem('contacts_recent') || '{}'); } catch { return {}; }
  });
  const markRecent = (contactId: string) => {
    setRecentContacts(prev => {
      const next = { ...prev, [contactId]: Date.now() };
      try { localStorage.setItem('contacts_recent', JSON.stringify(next)); } catch {}
      return next;
    });
  };
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioBlobRef = useRef<Blob | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const [photoUploading, setPhotoUploading] = useState(false);
  // Whose contacts: '' = the signed-in user's own list; a domain = that World's list, stored in the
  // World's own database (founder's account). Only Worlds the user may work in are offered.
  const [contactSource, setContactSource] = useState<string>('');
  const [contactWorlds, setContactWorlds] = useState<WorldChoice[]>([]);
  const [importProgress, setImportProgress] = useState<ImportProgress | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [worldsLoaded, setWorldsLoaded] = useState(false);
  const inWorld = Boolean(worldOf(tableId));
  // A World's founder or account holder works only in their World: no personal «Mine» list.
  // On a World's own host (contacts.<domain>) that World is the only list, for everyone.
  const onHost = (w: WorldChoice) => window.location.hostname === w.domain || window.location.hostname.endsWith(`.${w.domain}`);
  const homeWorld = contactWorlds.find(onHost)
    || (authUser?.role !== 'Superadmin' ? contactWorlds.find(w => w.relation !== 'operator') : undefined);
  const currentWorld = contactWorlds.find(w => w.domain === contactSource);
  // What this screen may do: everything in the user's own list; in a World, what its profile allows.
  const can = (f: ContactsFeature): boolean => !contactSource || Boolean(currentWorld?.features?.[f]);

  // Initialize: ensure tables exist, then load contacts
  useEffect(() => {
    if (!authUser?.userId || !worldsLoaded) return;
    setDbLoading(true);
    setDbError(null);
    setContacts([]);
    setSelectedContactId(null);
    setActiveLabel(null);
    setActiveView('contacts');
    Promise.all([
      contactSource ? Promise.resolve(worldTableId(contactSource)) : ensureContactsTable(authUser.userId),
      contactSource ? Promise.resolve(null) : ensureContactLogTable(authUser.userId),
      // SMS templates live on drizzle.vegvisr.org, which a World host (contacts.<domain>) cannot reach;
      // only loaded where SMS is on.
      contactSource && !currentWorld?.features?.sms ? Promise.resolve(null) : ensureSmsTemplatesTable(authUser.userId),
    ])
      .then(([cid, lid, stid]) => {
        // In a World the contact list is the World's; contact logs and calendar sync stay off there,
        // so nothing about the World's contacts is written to this user's own tables.
        const contactsId = contactSource ? worldTableId(contactSource) : cid;
        setTableId(contactsId);
        setLogTableId(contactSource ? null : lid);
        setSmsTemplatesTableId(stid);
        return Promise.all([loadContacts(contactsId), stid ? getSmsTemplates(stid) : Promise.resolve([])]);
      })
      .then(([loaded, templates]) => {
        setContacts(loaded);
        setSmsTemplates(templates);
        setDbLoading(false);
      })
      .catch(err => {
        setDbError(err instanceof Error ? err.message : 'Failed to load contacts');
        setDbLoading(false);
      });
    // E-mail templates load on their own: a failure here must not block the contact list.
    ensureEmailTemplatesTable(authUser.userId)
      .then(etid => {
        setEmailTemplatesTableId(etid);
        return getEmailTemplates(etid);
      })
      .then(setEmailTemplates)
      .catch(err => console.error('E-mail templates unavailable:', err));
  }, [authUser?.userId, contactSource, worldsLoaded]);

  useEffect(() => {
    if (!authUser?.userId) return;
    listContactWorlds()
      .then(ws => {
        setContactWorlds(ws);
        const host = window.location.hostname;
        const home = ws.find(w => host === w.domain || host.endsWith(`.${w.domain}`))
          || (authUser.role !== 'Superadmin' ? ws.find(w => w.relation !== 'operator') : undefined);
        if (home) setContactSource(home.domain);
      })
      .catch(() => setContactWorlds([]))
      .finally(() => setWorldsLoaded(true));
  }, [authUser?.userId]);

  // One import path for pasted text and uploaded files: Google or Kajabi CSV, sent in batches.
  const runImport = async (text: string): Promise<boolean> => {
    if (!tableId) return false;
    setImporting(true);
    setImportProgress(null);
    setImportNotice(null);
    try {
      const { format, contacts: parsed } = parseContactsCSV(text);
      if (!parsed.length) throw new Error('the file has no contacts');
      const r = await importContacts(tableId, parsed, format, setImportProgress);
      if (worldOf(tableId)) {
        setContacts(await loadContacts(tableId));
      } else {
        const withIds = parsed.map((c, i) => ({ ...c, id: r.ids[i] ?? c.id }));
        setContacts(prev => [...prev, ...withIds]);
      }
      setImportNotice(`${format === 'kajabi' ? 'Kajabi' : 'Google'}: ${parsed.length} read, ${r.inserted} new, ${r.merged} merged`);
      setError(null);
      return true;
    } catch (err) {
      setError(`Import failed: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  };

  const handleImport = async () => {
    if (!importText.trim() || !tableId) return;
    if (await runImport(importText)) {
      setIsImportModalOpen(false);
      setImportText('');
    }
  };

  const handleFileUpload = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !tableId) return;
    const reader = new FileReader();
    reader.onload = async (event) => {
      const text = event.target?.result as string;
      await runImport(text);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleDeleteContact = async (id: string) => {
    setContacts(prev => prev.filter(c => c.id !== id));
    if (selectedContactId === id) setSelectedContactId(null);
    if (tableId) {
      try { await deleteContact(tableId, id); } catch { /* already removed from UI */ }
    }
  };

  const handleAddContact = async () => {
    if (!addContactForm.fullName.trim() || !addContactForm.email.trim() || !tableId) {
      setError('Full name and email are required');
      return;
    }

    setAddContactLoading(true);
    try {
      const newContact: Contact = {
        id: '',
        firstName: addContactForm.fullName.split(' ')[0] || '',
        middleName: '',
        lastName: addContactForm.fullName.split(' ').slice(1).join(' ') || '',
        fullName: addContactForm.fullName,
        nickname: '',
        birthday: '',
        notes: '',
        photo: '',
        labels: [],
        emails: [{ value: addContactForm.email, label: 'Work' }],
        phones: addContactForm.phone ? [{ value: addContactForm.phone, label: 'Mobile' }] : [],
        addresses: [],
        websites: [],
        organization: { name: '', title: '', department: '' },
        meetingQuality: null,
        criticalNote: '',
        reminderSentAt: '',
      };

      const [id] = await bulkInsertContacts(tableId, [newContact]);
      newContact.id = id;
      setContacts(prev => [...prev, newContact]);
      setIsAddContactOpen(false);
      setAddContactForm({ fullName: '', email: '', phone: '' });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add contact');
    } finally {
      setAddContactLoading(false);
    }
  };

  const openEditModal = (contact: Contact) => {
    setEditingContact({ ...contact, labels: [...contact.labels] });
    setEditLabelInput('');
    setIsEditModalOpen(true);
  };

  const handleSaveContact = async () => {
    if (!editingContact || !tableId) return;
    try {
      await updateContact(tableId, editingContact.id, {
        full_name: editingContact.fullName,
        first_name: editingContact.firstName,
        middle_name: editingContact.middleName,
        last_name: editingContact.lastName,
        nickname: editingContact.nickname,
        photo: editingContact.photo,
        phones: JSON.stringify(editingContact.phones),
        emails: JSON.stringify(editingContact.emails),
        organization: JSON.stringify(editingContact.organization),
        websites: JSON.stringify(editingContact.websites),
        addresses: JSON.stringify(editingContact.addresses),
        birthday: editingContact.birthday,
        notes: editingContact.notes,
        labels: JSON.stringify(editingContact.labels),
      });
      setContacts(prev => prev.map(c => c.id === editingContact.id ? editingContact : c));
      setIsEditModalOpen(false);
      setEditingContact(null);
      setError(null);
    } catch (err) {
      console.error('Failed to save contact:', err);
      setError('Failed to save contact');
    }
  };

  const handleICalFileUpload = async (file: File) => {
    setICalLoading(true);
    setICalError(null);
    try {
      const content = await file.text();
      const events = parseICalFile(content);
      setICalEvents(events);
      setSelectedEventsToImport(new Set(events.map((_, i) => i.toString())));
    } catch (err) {
      setICalError(err instanceof Error ? err.message : 'Failed to parse iCal file');
      setICalEvents([]);
    } finally {
      setICalLoading(false);
    }
  };

  const handleImportSelectedEvents = async () => {
    if (!logTableId || icalEvents.length === 0 || !tableId) return;
    setICalLoading(true);
    setICalImportCancelled(false);
    setICalImportProgress({ current: 0, total: Array.from(selectedEventsToImport).length });

    try {
      let imported = 0;
      const selectedIndices = Array.from(selectedEventsToImport).map(Number);

      for (let eventIdx = 0; eventIdx < selectedIndices.length; eventIdx++) {
        // Check if cancelled
        if (icalImportCancelled) {
          setICalError('Import cancelled');
          break;
        }

        const eventIndex = selectedIndices[eventIdx];
        const event = icalEvents[eventIndex];
        if (!event) continue;

        // Check for duplicate event (deduplication)
        try {
          const alreadyImported = await checkEventUidExists(logTableId, event.uid);
          if (alreadyImported) {
            console.log(`Skipping event (already imported): ${event.summary}`);
            setICalImportProgress({ current: eventIdx + 1, total: selectedIndices.length });
            continue;
          }
        } catch (err) {
          console.warn(`Failed to check event UID: ${err}`);
          // Continue anyway, might be old database without event_uid column
        }

        // Get all matching contact IDs for this event
        const matchingContactIds = getMatchingContactIds(event, contacts);
        if (matchingContactIds.length === 0) {
          setICalImportProgress({ current: eventIdx + 1, total: selectedIndices.length });
          continue;
        }

        // Extract labels from event name
        const eventLabels = extractLabelsFromEventName(event.summary, Array.from(
          new Set(contacts.flatMap(c => c.labels))
        ));

        // Determine log type: "zoom" for 1-1 conversations, "Meeting" for others
        const isOneOnOne = event.summary.toLowerCase().includes('1-1');
        const contactType = isOneOnOne ? 'zoom' : 'Meeting';

        // Batch all operations for this event in parallel
        const promises = matchingContactIds.map(async (contactId) => {
          const contact = contacts.find(c => c.id === contactId);
          if (!contact) return;

          // Add log entry with the actual event date and event UID
          await addContactLog(
            logTableId,
            contactId,
            contact.fullName,
            contactType,
            `${event.summary}\n\n${event.description || ''}`.trim(),
            undefined,
            event.dateStart,
            event.uid
          );

          // Update contact labels if event name matched any labels
          if (eventLabels.length > 0) {
            const updatedLabels = Array.from(new Set([...contact.labels, ...eventLabels]));
            await updateContact(tableId, contactId, { labels: JSON.stringify(updatedLabels) });

            // Update local state
            setContacts(prev =>
              prev.map(c =>
                c.id === contactId ? { ...c, labels: updatedLabels } : c
              )
            );
          }

          imported++;
          setAnalyticsLoaded(false);
        });

        // Wait for all contact updates for this event to complete
        await Promise.all(promises);
        setICalImportProgress({ current: eventIdx + 1, total: selectedIndices.length });
      }

      // Refresh logs for selected contact
      if (selectedContactId) {
        const logs = await getContactLogs(logTableId, selectedContactId);
        setContactLogs(logs);
      }

      setError(null);
      setIsICalImportOpen(false);
      setICalEvents([]);
      setSelectedEventsToImport(new Set());
      setICalImportProgress({ current: 0, total: 0 });
      setICalImportCancelled(false);
      if (imported > 0) {
        alert(`Imported ${imported} meeting logs`);
      }
    } catch (err) {
      console.error('Failed to import events:', err);
      setICalError(err instanceof Error ? err.message : 'Failed to import events');
    } finally {
      setICalLoading(false);
      setICalImportCancelled(false);
    }
  };

  const handleDeleteLog = async (logId: string) => {
    setContactLogs(prev => prev.filter(l => l.id !== logId));
    setAnalyticsLoaded(false);
    if (logTableId) {
      try { await deleteContactLog(logTableId, logId); } catch { /* already removed from UI */ }
    }
  };

  const handleClearAll = async () => {
    setContacts([]);
    setSelectedContactId(null);
    setActiveLabel(null);
    setSelectedIds(new Set());
    if (tableId) {
      try { await deleteAllContacts(tableId); } catch { /* best-effort */ }
    }
  };

  const toggleSelect = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    setLabelPickerOpen(false);
    setRemoveLabelPickerOpen(false);
  };

  const toggleSelectAll = (filtered: Contact[]) => {
    const allSel = filtered.length > 0 && filtered.every(c => selectedIds.has(c.id));
    if (allSel) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map(c => c.id)));
    }
    setLabelPickerOpen(false);
    setRemoveLabelPickerOpen(false);
  };

  const applyLabel = async (label: string) => {
    const cleaned = cleanContactLabel(label);
    if (!cleaned || !tableId || selectedIds.size === 0) return;
    setLabelActionLoading(true);
    try {
      const ids = [...selectedIds];
      const idSet = new Set(ids);
      const spec = { action: 'add' as const, contactIds: ids, label: cleaned };
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => {
        if (!idSet.has(c.id)) return c;
        const next = computeUpdatedLabels(c.labels, spec);
        return next.changed ? { ...c, labels: next.labels } : c;
      }));
      ids.forEach(id => markRecent(id));
      setLabelPickerOpen(false);
      setNewLabelInput('');
      setSelectedIds(new Set());
      setError(null);
    } catch {
      setError('Failed to apply label. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  const removeLabelFromSelected = async (label: string) => {
    const cleaned = cleanContactLabel(label);
    if (!cleaned || !tableId || selectedIds.size === 0) return;
    setLabelActionLoading(true);
    try {
      const ids = [...selectedIds];
      const idSet = new Set(ids);
      const spec = { action: 'remove' as const, contactIds: ids, label: cleaned };
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => {
        if (!idSet.has(c.id)) return c;
        const next = computeUpdatedLabels(c.labels, spec);
        return next.changed ? { ...c, labels: next.labels } : c;
      }));
      setRemoveLabelPickerOpen(false);
      setSelectedIds(new Set());
      setError(null);
    } catch {
      setError('Failed to remove label from selected contacts. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  const addLabelToContact = async (contact: Contact, rawLabel: string) => {
    const cleaned = cleanContactLabel(rawLabel);
    if (!cleaned || !tableId) return;
    const spec = { action: 'add' as const, contactId: contact.id, label: cleaned };
    const next = computeUpdatedLabels(contact.labels, spec);
    if (!next.changed) {
      setContactLabelInput('');
      setContactLabelPopoverOpen(false);
      return;
    }
    setLabelActionLoading(true);
    try {
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => (c.id === contact.id ? { ...c, labels: next.labels } : c)));
      markRecent(contact.id);
      setContactLabelInput('');
      setContactLabelPopoverOpen(false);
      setError(null);
    } catch {
      setError('Failed to add label. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  const removeLabelFromContact = async (contact: Contact, label: string) => {
    if (!tableId) return;
    const spec = { action: 'remove' as const, contactId: contact.id, label };
    const next = computeUpdatedLabels(contact.labels, spec);
    if (!next.changed) return;
    setLabelActionLoading(true);
    try {
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => (c.id === contact.id ? { ...c, labels: next.labels } : c)));
      setError(null);
    } catch {
      setError('Failed to remove label. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  const handleRenameLabel = async () => {
    if (!tableId || !labelModal || labelModal.mode !== 'rename') return;
    const fromLabel = labelModal.label;
    const toLabel = cleanContactLabel(renameLabelInput);
    if (!toLabel || toLabel === fromLabel) {
      setLabelModal(null);
      return;
    }
    setLabelActionLoading(true);
    try {
      const spec = { action: 'rename' as const, fromLabel, toLabel };
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => {
        const next = computeUpdatedLabels(c.labels, spec);
        return next.changed ? { ...c, labels: next.labels } : c;
      }));
      if (activeLabel && activeLabel.toLowerCase() === fromLabel.toLowerCase()) {
        setActiveLabel(toLabel);
      }
      setLabelModal(null);
      setRenameLabelInput('');
      setError(null);
    } catch {
      setError('Failed to rename label. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  const handleDeleteLabel = async () => {
    if (!tableId || !labelModal || labelModal.mode !== 'delete') return;
    const target = labelModal.label;
    setLabelActionLoading(true);
    try {
      const spec = { action: 'delete' as const, label: target };
      await mutateContactLabels(tableId, spec, contacts);
      setContacts(prev => prev.map(c => {
        const next = computeUpdatedLabels(c.labels, spec);
        return next.changed ? { ...c, labels: next.labels } : c;
      }));
      if (activeLabel && activeLabel.toLowerCase() === target.toLowerCase()) {
        setActiveLabel(null);
      }
      setLabelModal(null);
      setError(null);
    } catch {
      setError('Failed to delete label. Please try again.');
    } finally {
      setLabelActionLoading(false);
    }
  };

  // ─── Log modal handlers ──────────────────────────────────────────────────────

  // presetType opens the modal with a type already chosen — 'Note' for the Note button.
  const openLogModal = (contact: Contact, presetType = '') => {
    setLogContact(contact);
    setLogType(presetType);
    setLogNotes('');
    setAudioUrl(null);
    setRecordingUrl(null);
    setRecordingStatus('');
    audioBlobRef.current = null;
    setIsLogModalOpen(true);
  };

  const closeLogModal = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
    setRecordingUrl(null);
    setAudioUrl(null);
    setIsLogModalOpen(false);
  };

  // SMS handlers
  const openSmsModal = (contact: Contact) => {
    setSmsContact(contact);
    const primaryPhone = contact.phones?.[0]?.value || '';
    setSmsPhoneNumber(primaryPhone);
    setSmsMessage('');
    setSmsError(null);
    setSmsSuccess(false);
    setIsSmsModalOpen(true);
  };

  const closeSmsModal = () => {
    setIsSmsModalOpen(false);
    setSmsMessage('');
    setSmsError(null);
    setSmsSuccess(false);
  };

  const handleSendSms = async () => {
    if (!smsContact || !smsPhoneNumber.trim() || !smsMessage.trim()) {
      setSmsError('Phone number and message are required');
      return;
    }

    setSmsSubmitting(true);
    setSmsError(null);

    try {
      // sms-gateway requires the signed-in user's token on public sends (2026-10-22).
      const response = await fetch('https://sms-gateway.torarnehave.workers.dev/api/sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-API-Token': getApiToken() || '' },
        body: JSON.stringify({
          to: smsPhoneNumber,
          message: smsMessage,
          sender: 'ContactHub',
        }),
      });

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ message: 'Failed to send SMS' }));
        throw new Error(errorData.message || `SMS sending failed (${response.status})`);
      }

      setSmsSuccess(true);
      setSmsMessage('');
      setTimeout(() => closeSmsModal(), 2000);
    } catch (err) {
      if (err instanceof TypeError && err.message.toLowerCase().includes('fetch')) {
        setSmsError('Network/CORS error while reaching SMS gateway. Please try again or verify gateway CORS settings.');
      } else {
        setSmsError(err instanceof Error ? err.message : 'Failed to send SMS');
      }
    } finally {
      setSmsSubmitting(false);
    }
  };

  // ─── Bulk SMS handlers ───────────────────────────────────────────────────────

  const openBulkSms = () => {
    setBulkSmsMessage('');
    setBulkSmsError(null);
    setBulkSmsResult(null);
    setBulkSmsProgress({ current: 0, total: 0 });
    setLabelPickerOpen(false);
    setIsBulkSmsOpen(true);
  };

  const closeBulkSms = () => {
    setIsBulkSmsOpen(false);
    setBulkSmsMessage('');
    setBulkSmsError(null);
    setBulkSmsResult(null);
  };

  const handleSendBulkSms = async () => {
    const recipients = contacts.filter(c => selectedIds.has(c.id) && c.phones?.[0]?.value);
    if (recipients.length === 0) {
      setBulkSmsError('None of the selected contacts have a phone number.');
      return;
    }
    if (!bulkSmsMessage.trim()) {
      setBulkSmsError('Message is required');
      return;
    }

    setBulkSmsSubmitting(true);
    setBulkSmsError(null);
    setBulkSmsResult(null);
    setBulkSmsProgress({ current: 0, total: recipients.length });

    const failed: { name: string; reason: string }[] = [];
    let sent = 0;

    for (let i = 0; i < recipients.length; i++) {
      const c = recipients[i];
      const phone = c.phones[0].value;
      try {
        const response = await fetch('https://sms-gateway.torarnehave.workers.dev/api/sms', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-API-Token': getApiToken() || '' },
          body: JSON.stringify({ to: phone, message: bulkSmsMessage, sender: 'ContactHub' }),
        });
        if (!response.ok) {
          const errorData = await response.json().catch(() => ({ message: 'Failed to send SMS' }));
          throw new Error(errorData.message || `SMS sending failed (${response.status})`);
        }
        sent++;
        markRecent(c.id);
      } catch (err) {
        const reason = err instanceof TypeError && err.message.toLowerCase().includes('fetch')
          ? 'Network/CORS error reaching SMS gateway'
          : err instanceof Error ? err.message : 'Failed to send SMS';
        failed.push({ name: c.fullName, reason });
      }
      setBulkSmsProgress({ current: i + 1, total: recipients.length });
    }

    setBulkSmsResult({ sent, failed });
    setBulkSmsSubmitting(false);
  };

  // ─── RealTime slug handlers (add emails to a room's approved list) ────────────

  const openSlugModal = async (emails: string[]) => {
    const cleaned = Array.from(new Set(emails.map(e => e.trim().toLowerCase()).filter(Boolean)));
    setSlugEmails(cleaned);
    setSlugResult(null);
    setSlugsError(null);
    setSelectedSlugId('');
    setLabelPickerOpen(false);
    setIsSlugModalOpen(true);
    setSlugsLoading(true);
    try {
      const list = await listSlugs();
      setSlugs(list);
      if (list.length === 1) setSelectedSlugId(list[0].id);
    } catch (err) {
      setSlugsError(err instanceof Error ? err.message : 'Failed to load room slugs');
    } finally {
      setSlugsLoading(false);
    }
  };

  const closeSlugModal = () => {
    setIsSlugModalOpen(false);
    setSlugEmails([]);
    setSlugResult(null);
    setSlugsError(null);
    setSelectedSlugId('');
  };

  const handleAddToSlug = async () => {
    const slug = slugs.find(s => s.id === selectedSlugId);
    if (!slug) {
      setSlugsError('Pick a room slug first.');
      return;
    }
    if (slugEmails.length === 0) {
      setSlugsError('None of the selected contacts have an email address.');
      return;
    }
    setSlugSubmitting(true);
    setSlugsError(null);
    try {
      const { merged, added } = mergeEmails(slug.allowedEmails, slugEmails);
      if (added.length > 0) {
        await updateSlugAllowedEmails(slug.id, merged);
        // Reflect the new list locally so a re-add in the same session is accurate.
        setSlugs(prev => prev.map(s => (s.id === slug.id ? { ...s, allowedEmails: merged } : s)));
      }
      setSlugResult({
        slug: slug.slug,
        added: added.length,
        alreadyPresent: slugEmails.length - added.length,
      });
    } catch (err) {
      setSlugsError(err instanceof Error ? err.message : 'Failed to update slug');
    } finally {
      setSlugSubmitting(false);
    }
  };

  const submitLog = async () => {
    if (!logContact || !logTableId || !logType) return;
    setLogSubmitting(true);
    try {
      await addContactLog(logTableId, logContact.id, logContact.fullName, logType, logNotes, recordingUrl ?? undefined);
      markRecent(logContact.id);
      setAnalyticsLoaded(false);
      closeLogModal();
    } catch {
      setError('Failed to save log entry. Please try again.');
    } finally {
      setLogSubmitting(false);
    }
  };

  const openLogHistory = async (contact: Contact) => {
    if (!logTableId) return;
    setLogContact(contact);
    setIsLogHistoryOpen(true);
    setLogsLoading(true);
    try {
      const logs = await getContactLogs(logTableId, contact.id);
      setContactLogs(logs);
    } catch {
      setContactLogs([]);
    } finally {
      setLogsLoading(false);
    }
  };

  // ─── Voice recording handlers ────────────────────────────────────────────────

  const startVoiceRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioChunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => { audioChunksRef.current.push(e.data); };
      recorder.onstop = async () => {
        const blob = new Blob(audioChunksRef.current, { type: 'audio/webm' });
        audioBlobRef.current = blob;
        setAudioUrl(URL.createObjectURL(blob));
        stream.getTracks().forEach(t => t.stop());
        // Auto-upload to R2
        setUploading(true);
        setRecordingStatus('Uploading...');
        try {
          const fileName = `contact-log-${Date.now()}.webm`;
          const res = await fetch('https://norwegian-transcription-worker.torarnehave.workers.dev/upload', {
            method: 'POST',
            headers: { 'X-File-Name': encodeURIComponent(fileName) },
            body: blob,
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = await res.json() as { audioUrl?: string; r2Key?: string };
          setRecordingUrl(data.audioUrl ?? null);
          // Register in audio-portfolio KV so the agent's list_recordings can find it.
          // The recording is already safe in R2 and gets attached to the contact log
          // (Drizzle) below — this KV entry is a secondary search index. It used to be
          // fire-and-forget with the response ignored and all errors swallowed, so a
          // failed registration silently made recordings invisible to the chat agent
          // (July 2026 incident). Now: check res.ok, retry, and surface the outcome.
          const portfolioEmail = authUser?.email || 'unknown@vegvisr.org';
          let indexed = false;
          for (let attempt = 1; attempt <= 3 && !indexed; attempt++) {
            try {
              const pRes = await fetch('https://audio-portfolio-worker.torarnehave.workers.dev/save-recording', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'X-User-Email': portfolioEmail, 'X-API-Token': getApiToken() || '' },
                body: JSON.stringify({
                  userEmail: portfolioEmail,
                  fileName,
                  displayName: `Contact Log Recording - ${new Date().toLocaleDateString()}`,
                  r2Key: data.r2Key || '',
                  r2Url: data.audioUrl || '',
                  fileSize: blob.size,
                  duration: 0,
                  tags: ['contacts', 'voice-note'],
                  category: 'Contacts',
                  audioFormat: 'webm',
                }),
              });
              if (pRes.ok) { indexed = true; break; }
              console.warn(`[portfolio] save-recording HTTP ${pRes.status} (attempt ${attempt}/3)`);
            } catch (err) {
              console.warn(`[portfolio] save-recording failed (attempt ${attempt}/3):`, err);
            }
            if (attempt < 3) await new Promise(r => setTimeout(r, 500 * attempt));
          }
          setRecordingStatus(indexed
            ? 'Recording saved ✓'
            : 'Lagret ✓ — søkeindeks feilet (opptaket er trygt og festes på kontakten)');
        } catch (err) {
          setRecordingStatus('Upload failed — recording not saved');
          setError('Audio upload failed: ' + (err instanceof Error ? err.message : String(err)));
        } finally {
          setUploading(false);
        }
      };
      recorder.start();
      setIsRecording(true);
      setRecordingStatus('Recording...');
    } catch (err) {
      setError('Microphone access denied: ' + (err instanceof Error ? err.message : String(err)));
    }
  };

  const stopVoiceRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  // Transcribe a saved recording via OpenAI Whisper (on demand)
  const transcribeLogEntry = async (log: ContactLog) => {
    if (!log.recording_url || !logTableId) return;
    setTranscribingLogId(log.id);
    try {
      // 1. Fetch the audio blob from R2
      const audioRes = await fetch(log.recording_url);
      if (!audioRes.ok) throw new Error(`Could not download audio (${audioRes.status})`);
      const audioBlob = await audioRes.blob();

      // 2. POST as FormData to OpenAI Whisper via openai-worker
      const fd = new FormData();
      // Derive a filename from the URL; Whisper needs a recognisable extension
      const ext = log.recording_url.split('?')[0].split('.').pop() || 'webm';
      fd.append('file', audioBlob, `recording.${ext}`);
      fd.append('model', 'whisper-1');
      fd.append('language', 'no');   // Norwegian — improves accuracy
      if (authUser?.userId) fd.append('userId', authUser.userId);

      const res = await fetch('https://openai.vegvisr.org/audio', {
        method: 'POST',
        body: fd,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.status.toString());
        throw new Error(`Whisper error ${res.status}: ${errText}`);
      }
      const data = await res.json() as { text?: string; transcription?: string };
      const text = data.text || data.transcription || '';
      const updated = log.notes ? log.notes + '\n\n' + text : text;
      // Save back to DB
      await fetch('https://drizzle.vegvisr.org/update', {
        method: 'POST',
        headers: drizzleHeaders(),
        body: JSON.stringify({ tableId: logTableId, id: log.id, record: { notes: updated } }),
      });
      setContactLogs(prev => prev.map(l => l.id === log.id ? { ...l, notes: updated } : l));
    } catch (err) {
      setError('Transcription failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setTranscribingLogId(null);
    }
  };

  // ─── Photo upload ────────────────────────────────────────────────────────────

  // Direct URL (e.g. dragged from photos app) — no re-upload needed, just store the URL
  const handlePhotoUrl = async (url: string, contactId: string) => {
    if (!tableId) return;
    if (!can('photo')) return; // a World's profile decides (the upload lands in the signed-in person's storage)
    if (!url.startsWith('http')) return;
    setPhotoUploading(true);
    try {
      await updateContact(tableId, contactId, { photo: url });
      setContacts(prev => prev.map(c => c.id === contactId ? { ...c, photo: url } : c));
    } catch (err) {
      setError('Photo update failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setPhotoUploading(false);
    }
  };

  const handlePhotoUpload = async (file: File, contactId: string) => {
    if (!tableId) return;
    if (!can('photo')) return; // a World's profile decides (the upload lands in the signed-in person's storage)
    if (!file.type.startsWith('image/')) { setError('Please select an image file.'); return; }
    setPhotoUploading(true);
    try {
      // photos-api /upload was anonymous until 2026-09-27, when the last anonymous write was
      // closed. It authenticates with X-API-Token = the user's emailVerificationToken; the
      // `userEmail` form field below is ignored by the worker, which reads identity from the
      // token alone. Without the header every paste failed with HTTP 401.
      const apiToken = getApiToken();
      if (!apiToken) throw new Error('Not signed in — log in again to upload a photo.');

      const fd = new FormData();
      fd.append('file', file);
      if (authUser?.email) fd.append('userEmail', authUser.email);
      // No Content-Type header: the browser sets the multipart boundary itself.
      const res = await fetch('https://photos-api.vegvisr.org/upload', {
        method: 'POST',
        headers: { 'X-API-Token': apiToken },
        body: fd,
      });
      if (!res.ok) {
        const detail = await res.json().catch(() => null);
        throw new Error(detail?.error || `HTTP ${res.status}`);
      }
      const data = await res.json() as { urls: string[] };
      const url = data.urls?.[0];
      if (!url) throw new Error('No URL returned');
      await updateContact(tableId, contactId, { photo: url });
      setContacts(prev => prev.map(c => c.id === contactId ? { ...c, photo: url } : c));
    } catch (err) {
      setError('Photo upload failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setPhotoUploading(false);
    }
  };

  // Load upcoming events when a contact is selected
  useEffect(() => {
    if (!selectedContactId || !logTableId) { setUpcomingEvents([]); setLastReportLog(null); return; }
    let cancelled = false;
    getContactLogs(logTableId, selectedContactId).then(logs => {
      if (cancelled) return;
      const now = new Date();
      setUpcomingEvents(logs.filter(l => l.event_uid && new Date(l.logged_at) > now));
      setLastReportLog(logs.find(l => l.contact_type === 'Report') ?? null);
    }).catch(() => { if (!cancelled) { setUpcomingEvents([]); setLastReportLog(null); } });
    return () => { cancelled = true; };
  }, [selectedContactId, logTableId]);

  // Paste image anywhere when a contact is selected
  useEffect(() => {
    if (!selectedContactId) return;
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) handlePhotoUpload(file, selectedContactId);
          break;
        }
      }
    };
    document.addEventListener('paste', onPaste);
    return () => document.removeEventListener('paste', onPaste);
  }, [selectedContactId, tableId]); // eslint-disable-line react-hooks/exhaustive-deps

  const labelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    contacts.forEach(c => c.labels.forEach(l => counts.set(l, (counts.get(l) || 0) + 1)));
    return counts;
  }, [contacts]);

  const allLabels = useMemo(() => {
    return Array.from(labelCounts.keys()).sort((a, b) => a.localeCompare(b));
  }, [labelCounts]);

  const selectedLabelsWithCounts = useMemo(() => {
    if (selectedIds.size === 0) return [] as Array<{ label: string; count: number }>;
    const counts = new Map<string, number>();
    contacts.forEach(c => {
      if (!selectedIds.has(c.id)) return;
      c.labels.forEach(l => counts.set(l, (counts.get(l) || 0) + 1));
    });
    return Array.from(counts.entries())
      .map(([label, count]) => ({ label, count }))
      .sort((a, b) => a.label.localeCompare(b.label));
  }, [contacts, selectedIds]);

  useEffect(() => {
    setContactLabelPopoverOpen(false);
    setContactLabelInput('');
  }, [selectedContactId]);

  const filteredContacts = useMemo(() => {
    return contacts
      .filter(c => {
        const matchesSearch =
          c.fullName.toLowerCase().includes(searchQuery.toLowerCase()) ||
          c.emails.some(e => e.value.toLowerCase().includes(searchQuery.toLowerCase())) ||
          c.phones.some(p => p.value.toLowerCase().includes(searchQuery.toLowerCase()));
        const matchesLabel = !activeLabel || c.labels.includes(activeLabel);
        return matchesSearch && matchesLabel;
      })
      .sort((a, b) => {
        const ra = recentContacts[a.id] || 0;
        const rb = recentContacts[b.id] || 0;
        if (ra && rb) return rb - ra;   // both recent → newest first
        if (ra) return -1;              // only a is recent → a floats up
        if (rb) return 1;               // only b is recent → b floats up
        return a.fullName.localeCompare(b.fullName); // neither → alphabetical
      });
  }, [contacts, searchQuery, activeLabel, recentContacts]);

  const selectedContact = contacts.find(c => c.id === selectedContactId);
  const [registerContact, setRegisterContact] = useState<Contact | null>(null);

  const ensureAllLogsLoaded = async () => {
    if (!logTableId || analyticsLoaded) return;
    setAnalyticsLoading(true);
    try {
      const logs = await getAllContactLogs(logTableId);
      setAllLogs(logs.filter(l => l.contact_type !== 'Report'));
      setAnalyticsLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load activity logs');
    } finally {
      setAnalyticsLoading(false);
    }
  };

  const reportRows = useMemo(() => {
    const now = new Date();
    const logsByContact = new Map<string, ContactLog[]>();
    for (const log of allLogs) {
      if (!logsByContact.has(log.contact_id)) logsByContact.set(log.contact_id, []);
      logsByContact.get(log.contact_id)!.push(log);
    }

    const rows = contacts.map(contact => {
      const logs = (logsByContact.get(contact.id) || [])
        .filter(log => !Number.isNaN(new Date(log.logged_at).getTime()))
        .sort((a, b) => new Date(b.logged_at).getTime() - new Date(a.logged_at).getTime());
      const lastMeeting = logs[0]?.logged_at || '';
      const reminderSentAt = contact.reminderSentAt || '';
      const hasLogAfterReminder = Boolean(reminderSentAt) && logs.some(log => new Date(log.logged_at) > new Date(reminderSentAt));
      const noMeetingThreeWeeks = !lastMeeting || ((now.getTime() - new Date(lastMeeting).getTime()) >= (21 * 24 * 60 * 60 * 1000));

      return {
        contact,
        logs,
        lastMeeting,
        nextMeeting: logs.filter(log => new Date(log.logged_at) > now).sort((a, b) => new Date(a.logged_at).getTime() - new Date(b.logged_at).getTime())[0]?.logged_at || '',
        noMeetingThreeWeeks,
        noBookingAfterReminder: Boolean(reminderSentAt) && !hasLogAfterReminder,
      };
    });

    return rows.sort((left, right) => {
      const getSortable = (row: typeof rows[number]) => {
        switch (reportSort.key) {
          case 'name': return row.contact.fullName.toLowerCase();
          case 'meetingQuality': return row.contact.meetingQuality ?? -1;
          case 'reminderSentAt': return row.contact.reminderSentAt ? new Date(row.contact.reminderSentAt).getTime() : -Infinity;
          case 'noMeetingThreeWeeks': return row.noMeetingThreeWeeks ? 1 : 0;
          case 'noBookingAfterReminder': return row.noBookingAfterReminder ? 1 : 0;
          case 'lastMeeting':
          default:
            return row.lastMeeting ? new Date(row.lastMeeting).getTime() : -Infinity;
        }
      };
      const a = getSortable(left);
      const b = getSortable(right);
      if (a === b) return 0;
      return reportSort.direction === 'asc' ? (a > b ? 1 : -1) : (a > b ? -1 : 1);
    });
  }, [allLogs, contacts, reportSort]);

  const saveReportFields = async (contact: Contact) => {
    if (!tableId) return;
    setReportSavingContactId(contact.id);
    try {
      await updateContact(tableId, contact.id, {
        meeting_quality: contact.meetingQuality,
        critical_note: contact.criticalNote,
        reminder_sent_at: contact.reminderSentAt,
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save report fields');
    } finally {
      setReportSavingContactId(null);
    }
  };

  const openReportSend = async (contact: Contact) => {
    const built = buildReport(contact);
    if ('error' in built) {
      setReportSend({ contact, report: null, samtaler: [], loading: false, sending: false, error: built.error, done: null, extras: emptyExtras() });
      return;
    }
    const { report } = built;
    setReportSend({ contact, report, samtaler: [], loading: true, sending: false, error: null, done: null, extras: emptyExtras() });
    try {
      const matches = matchSamtaler(await fetchSamtaler(), contact, report.dato);
      const emails = contact.emails.map(e => e.value).filter(Boolean).join(', ') || 'ingen e-post';
      const error = matches.length === 0
        ? `Ingen samtale i CMS med e-post (${emails}) og dato ${report.dato}.`
        : matches.length > 1 ? `Flere samtaler i CMS samme dato (${matches.map(m => '#' + m.id).join(', ')}) — kan ikke velge automatisk.` : null;
      setReportSend(prev => prev && prev.contact.id === contact.id ? { ...prev, samtaler: matches, loading: false, error } : prev);
    } catch (err) {
      setReportSend(prev => prev ? { ...prev, loading: false, error: err instanceof Error ? err.message : 'Kunne ikke hente samtaler fra CMS.' } : prev);
    }
  };

  const confirmReportSend = async () => {
    if (!reportSend || !reportSend.report || reportSend.samtaler.length !== 1 || reportSend.sending || reportSend.done) return;
    const { contact, report } = reportSend;
    const samtale = reportSend.samtaler[0];
    const extrasError = validateExtras(samtale, reportSend.extras);
    if (extrasError) { setReportSend(prev => prev && { ...prev, error: extrasError }); return; }
    const extra = extrasSummary(samtale, reportSend.extras);
    setReportSend(prev => prev && { ...prev, sending: true, error: null });
    try {
      const result = await sendRapport(samtale.id, { ...report, extras: reportSend.extras }, samtale);
      let logError: string | null = null;
      if (logTableId) {
        try {
          const sentAt = new Date();
          const summary = `Rapport sendt til Enkel endring CMS\nSamtale #${result.coachingId} · ${report.dato}${samtale.tidspunkt ? ' ' + samtale.tidspunkt : ''}\nStatus: ${report.status}${report.utfall ? ' · ' + report.utfall : ''}${extra ? `\n${extra[0].toUpperCase()}${extra.slice(1)}` : ''}\n\n${report.notater}`;
          await addContactLog(logTableId, contact.id, contact.fullName, 'Report', summary, undefined, sentAt, undefined, {
            coaching_id: String(result.coachingId),
            status: report.status,
            utfall: report.utfall ?? '',
            rapport_sendt_at: sentAt.toISOString(),
          });
          setAnalyticsLoaded(false);
          const logs = await getContactLogs(logTableId, contact.id);
          setLastReportLog(logs.find(l => l.contact_type === 'Report') ?? null);
        } catch {
          logError = 'Rapporten ble sendt til CMS, men loggføringen i Contacts feilet.';
        }
      }
      setReportSend(prev => prev && { ...prev, sending: false, done: { coachingId: result.coachingId }, error: logError });
    } catch (err) {
      setReportSend(prev => prev && { ...prev, sending: false, error: err instanceof Error ? err.message : 'Sending feilet.' });
    }
  };

  const updateReportContact = (contactId: string, patch: Partial<Contact>) => {
    setContacts(prev => prev.map(contact => contact.id === contactId ? { ...contact, ...patch } : contact));
    if (selectedContactId === contactId) {
      setEditingContact(prev => prev && prev.id === contactId ? { ...prev, ...patch } : prev);
    }
  };

  // Phones: close the drawer once the user has picked something from it.
  useEffect(() => {
    if (isMobile) setIsSidebarOpen(false);
  }, [isMobile, activeLabel, isImportModalOpen, isICalImportOpen, isCalSyncOpen]);

  // Phones: switching view leaves any open contact so the new view is visible.
  const switchView = (view: typeof activeView) => {
    setActiveView(view);
    if (view === 'analytics' || view === 'reports') ensureAllLogsLoaded();
  };

  return (
    <div className="flex flex-1 overflow-hidden bg-[#F9FAFB] text-[#111827] font-sans relative">
      {/* Phone drawer backdrop */}
      {isMobile && isSidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/40"
          onClick={() => setIsSidebarOpen(false)}
          aria-hidden="true"
        />
      )}
      {/* Sidebar */}
      <motion.aside
        initial={false}
        animate={{ width: isSidebarOpen ? (isMobile ? 300 : 280) : 0, opacity: isSidebarOpen ? 1 : 0 }}
        className={cn(
          "bg-white border-r border-[#E5E7EB] overflow-hidden flex-shrink-0",
          isMobile && "fixed inset-y-0 left-0 z-40 shadow-2xl"
        )}
      >
        <div className="p-6 h-full flex flex-col">
          <div className="flex items-center gap-3 mb-8">
            <img src={worldBrand?.logoUrl || "https://favicons.vegvisr.org/favicons/1781969399455-1-1781969469003-180x180.png"} alt={worldBrand?.name || "Contacts"} className="w-10 h-10 rounded-xl object-contain" />
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight truncate" style={worldBrand?.fontDisplay ? { fontFamily: worldBrand.fontDisplay } : undefined}>{worldBrand?.name || 'ContactHub'}</h1>
              {worldBrand && <p className="text-xs text-[#6B7280]">{worldBrand.lang === 'no' ? 'Kontakter' : 'Contacts'}</p>}
            </div>
            {isMobile && (
              <button
                type="button"
                aria-label="Close menu"
                onClick={() => setIsSidebarOpen(false)}
                className="ml-auto w-11 h-11 flex items-center justify-center rounded-xl text-[#374151] hover:bg-[#F3F4F6] flex-shrink-0"
              >
                <X size={22} />
              </button>
            )}
          </div>

          {contactWorlds.length > 0 && (
            <div className="mb-6">
              <label htmlFor="contact-source" className="block text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-1">Contacts of</label>
              <select
                id="contact-source"
                value={contactSource}
                onChange={(e) => setContactSource(e.target.value)}
                disabled={importing}
                className="w-full py-2 px-3 bg-white border border-[#E5E7EB] rounded-lg text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
              >
                {!homeWorld && <option value="">Mine</option>}
                {contactWorlds.map(w => (
                  <option key={w.domain} value={w.domain}>{w.name} ({w.domain})</option>
                ))}
              </select>
              {inWorld && (
                <p className="mt-1 text-[11px] text-[#6B7280]">Stored in {contactSource}'s own database.</p>
              )}
            </div>
          )}

          <div className="space-y-2 mb-8">
            <button
              type="button"
              onClick={() => setIsImportModalOpen(true)}
              className="w-full py-3 px-4 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-xl font-medium transition-all flex items-center justify-center gap-2 shadow-sm"
            >
              <Plus size={20} />
              Import Contacts
            </button>
            {can('calendar') && (<>
            <button
              type="button"
              onClick={() => setIsICalImportOpen(true)}
              className="w-full py-3 px-4 bg-[#6B7280] hover:bg-[#565E6E] text-white rounded-xl font-medium transition-all flex items-center justify-center gap-2 shadow-sm"
            >
              <Calendar size={20} />
              Import Calendar
            </button>
            <button
              type="button"
              onClick={() => setIsCalSyncOpen(true)}
              className="w-full py-3 px-4 bg-[#0EA5E9] hover:bg-[#0284C7] text-white rounded-xl font-medium transition-all flex items-center justify-center gap-2 shadow-sm"
            >
              <Calendar size={20} />
              Sync Google Calendar
            </button>
            </>)}
          </div>

          <nav className="space-y-1 flex-1 overflow-y-auto">
            <button
              type="button"
              onClick={() => setActiveLabel(null)}
              className={cn(
                "w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-colors",
                !activeLabel ? "bg-[#F3F4F6] text-[var(--brand-accent,#4F46E5)]" : "text-[#6B7280] hover:bg-[#F9FAFB]"
              )}
            >
              <User size={18} />
              All Contacts
              <span className="ml-auto text-xs opacity-60">{contacts.length}</span>
            </button>

            <div className="pt-4 pb-2 px-4 text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider">Labels</div>

            {allLabels.map(label => (
              <div
                key={label}
                className={cn(
                  "group flex items-center gap-1 rounded-lg transition-colors pr-1.5",
                  activeLabel === label ? "bg-[#F3F4F6] text-[var(--brand-accent,#4F46E5)]" : "text-[#6B7280] hover:bg-[#F9FAFB]"
                )}
              >
                <button
                  type="button"
                  onClick={() => setActiveLabel(label)}
                  className="flex-1 min-w-0 flex items-center gap-3 pl-4 pr-1 py-2.5 text-sm font-medium text-left"
                >
                  <Filter size={16} className="flex-shrink-0" />
                  <span className="truncate">{label}</span>
                  <span className="ml-auto text-xs opacity-60 flex-shrink-0">
                    {labelCounts.get(label) || 0}
                  </span>
                </button>
                <div className="flex items-center gap-0.5 md:opacity-0 md:group-hover:opacity-100 md:focus-within:opacity-100 transition-opacity flex-shrink-0">
                  <button
                    type="button"
                    aria-label={`Rename label ${label}`}
                    title={`Rename "${label}"`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setRenameLabelInput(label);
                      setLabelModal({ mode: 'rename', label });
                    }}
                    className="p-1.5 rounded-md text-[#6B7280] hover:text-[var(--brand-accent,#4F46E5)] hover:bg-white transition-colors"
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete label ${label}`}
                    title={`Delete "${label}" from all contacts`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setLabelModal({ mode: 'delete', label });
                    }}
                    className="p-1.5 rounded-md text-[#6B7280] hover:text-red-600 hover:bg-red-50 transition-colors"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            ))}

            {contacts.length > 0 && can('clear_all') && (
              <button
                type="button"
                onClick={handleClearAll}
                className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium text-red-500 hover:bg-red-50 transition-colors mt-4"
              >
                <Trash2 size={18} />
                Clear All Contacts
              </button>
            )}
          </nav>
        </div>
      </motion.aside>

      {/* Main Content */}
      <main className="flex-1 flex flex-col min-w-0">
        <header className={cn("h-16 bg-white border-b border-[#E5E7EB] flex items-center px-2 md:px-6 gap-2 md:gap-4 sticky top-0 z-10", activeView === 'contacts' && selectedContact && "hidden md:flex")}>
          <button
            type="button"
            aria-label="Toggle sidebar"
            onClick={() => setIsSidebarOpen(!isSidebarOpen)}
            className="p-2 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280] w-11 h-11 md:w-auto md:h-auto flex items-center justify-center flex-shrink-0"
          >
            <Menu size={20} />
          </button>

          <div className="relative flex-1 max-w-2xl">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#9CA3AF]" size={18} />
            <input
              type="text"
              placeholder="Search contacts..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2.5 md:py-2 bg-[#F3F4F6] border-none rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none transition-all"
            />
          </div>

          {/* View toggle tabs (phones use the bottom tab bar instead) */}
          <div className="hidden md:flex items-center gap-1 bg-[#F3F4F6] rounded-xl p-1">
            <button
              type="button"
              onClick={() => setActiveView('contacts')}
              className={cn(
                "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors",
                activeView === 'contacts'
                  ? "bg-white text-[#111827] shadow-sm"
                  : "text-[#6B7280] hover:text-[#111827]"
              )}
            >
              Contacts
            </button>
            {can('analytics') && (
            <button
              type="button"
              onClick={() => {
                setActiveView('analytics');
                ensureAllLogsLoaded();
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors",
                activeView === 'analytics'
                  ? "bg-white text-[#111827] shadow-sm"
                  : "text-[#6B7280] hover:text-[#111827]"
              )}
            >
              Analytics
            </button>
            )}
            {can('calendar') && (
            <button
              type="button"
              onClick={() => setActiveView('calendar')}
              className={cn(
                "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors",
                activeView === 'calendar'
                  ? "bg-white text-[#111827] shadow-sm"
                  : "text-[#6B7280] hover:text-[#111827]"
              )}
            >
              <Calendar className="w-4 h-4 inline mr-1" />
              Day View
            </button>
            )}
            {can('reports') && (
            <button
              type="button"
              onClick={() => {
                setActiveView('reports');
                ensureAllLogsLoaded();
              }}
              className={cn(
                "px-3 py-1.5 rounded-lg text-sm font-medium transition-colors",
                activeView === 'reports'
                  ? "bg-white text-[#111827] shadow-sm"
                  : "text-[#6B7280] hover:text-[#111827]"
              )}
            >
              Reports
            </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {can('reports') && (
            <button
              type="button"
              onClick={() => setPendingReports({})}
              className="px-3 py-2 h-11 md:h-auto rounded-lg bg-[#ECFDF5] hover:bg-[#D1FAE5] text-[#047857] text-sm font-medium whitespace-nowrap"
            >
              <span className="md:hidden">Venter</span>
              <span className="hidden md:inline">Venter på rapport</span>
            </button>
            )}
            <input type="file" accept=".csv" onChange={handleFileUpload} className="hidden" ref={fileInputRef} aria-label="Upload CSV file" />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280] hidden md:flex items-center gap-2 text-sm font-medium"
            >
              <Upload size={18} />
              <span className="hidden sm:inline">Upload CSV</span>
            </button>
            <span className="hidden md:inline-flex"><BuildPill /></span>
          </div>
        </header>

        {activeView === 'analytics' ? (
          <AnalyticsView
            contacts={contacts}
            logs={allLogs}
            loading={analyticsLoading}
          />
        ) : activeView === 'reports' ? (
          <div className="flex-1 overflow-auto p-3 md:p-6">
            <div className="bg-white border border-[#E5E7EB] rounded-2xl overflow-hidden">
              <div className="px-6 py-4 border-b border-[#E5E7EB] flex items-center justify-between">
                <div>
                  <h2 className="text-xl font-bold text-[#111827]">Client Reports</h2>
                  <p className="text-sm text-[#6B7280] mt-1">Sort and follow up on quality, reminders, and clients who have gone quiet.</p>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="min-w-full text-sm">
                  <thead className="bg-[#F9FAFB] text-[#6B7280]">
                    <tr>
                      {[
                        ['name', 'Client'],
                        ['lastMeeting', 'Last Meeting'],
                        ['meetingQuality', 'Quality'],
                        ['reminderSentAt', 'Reminder Sent'],
                        ['noMeetingThreeWeeks', 'No Meeting 3 Weeks'],
                        ['noBookingAfterReminder', 'No Booking After Reminder'],
                        ['critical_note', 'Critical Note'],
                      ].map(([key, label]) => (
                        <th key={key} className="px-4 py-3 text-left font-semibold whitespace-nowrap">
                          {key === 'critical_note' ? label : (
                            <button type="button" onClick={() => setReportSort(current => current.key === key ? { key: current.key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key: key as typeof reportSort.key, direction: key === 'name' ? 'asc' : 'desc' })}>
                              {label}
                            </button>
                          )}
                        </th>
                      ))}
                      <th className="px-4 py-3" />
                    </tr>
                  </thead>
                  <tbody>
                    {reportRows.map(({ contact, lastMeeting, nextMeeting, noMeetingThreeWeeks, noBookingAfterReminder }) => (
                      <tr key={contact.id} className="border-t border-[#F3F4F6] align-top">
                        <td className="px-4 py-3 min-w-[220px]">
                          <button type="button" className="text-left" onClick={() => { setActiveView('contacts'); setSelectedContactId(contact.id); }}>
                            <p className="font-semibold text-[#111827]">{contact.fullName}</p>
                            <p className="text-xs text-[#6B7280]">{contact.emails[0]?.value || contact.phones[0]?.value || 'No contact info'}</p>
                            {nextMeeting && <p className="text-[11px] text-[#9CA3AF] mt-1">Next: {new Date(nextMeeting).toLocaleString()}</p>}
                          </button>
                        </td>
                        <td className="px-4 py-3 whitespace-nowrap">{lastMeeting ? new Date(lastMeeting).toLocaleString() : '—'}</td>
                        <td className="px-4 py-3">
                          <select
                            value={contact.meetingQuality ?? ''}
                            onChange={e => updateReportContact(contact.id, { meetingQuality: e.target.value ? Number(e.target.value) : null })}
                            className="px-2 py-2 rounded-lg border border-[#E5E7EB] bg-white"
                          >
                            <option value="">Unset</option>
                            <option value="4">4 - Good flow</option>
                            <option value="3">3 - Stable</option>
                            <option value="2">2 - Needs attention</option>
                            <option value="1">1 - Need manager support</option>
                          </select>
                        </td>
                        <td className="px-4 py-3">
                          <input
                            type="date"
                            value={contact.reminderSentAt ? contact.reminderSentAt.slice(0, 10) : ''}
                            onChange={e => updateReportContact(contact.id, { reminderSentAt: e.target.value })}
                            className="px-2 py-2 rounded-lg border border-[#E5E7EB] bg-white"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn("px-2 py-1 rounded-full text-xs font-semibold", noMeetingThreeWeeks ? 'bg-red-100 text-red-700' : 'bg-emerald-100 text-emerald-700')}>
                            {noMeetingThreeWeeks ? 'Overdue' : 'Recent'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className={cn("px-2 py-1 rounded-full text-xs font-semibold", noBookingAfterReminder ? 'bg-amber-100 text-amber-700' : 'bg-slate-100 text-slate-600')}>
                            {noBookingAfterReminder ? 'Yes' : 'No'}
                          </span>
                        </td>
                        <td className="px-4 py-3 min-w-[260px]">
                          <input
                            type="text"
                            value={contact.criticalNote}
                            onChange={e => updateReportContact(contact.id, { criticalNote: e.target.value })}
                            placeholder="Critical note for follow-up"
                            className="w-full px-3 py-2 rounded-lg border border-[#E5E7EB] bg-white"
                          />
                        </td>
                        <td className="px-4 py-3">
                          <button
                            type="button"
                            onClick={() => saveReportFields(contact)}
                            className="px-3 py-2 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-lg text-sm font-medium transition-colors disabled:opacity-50"
                            disabled={reportSavingContactId === contact.id}
                          >
                            {reportSavingContactId === contact.id ? 'Saving…' : 'Save'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        ) : activeView === 'calendar' ? (
          <DayView userEmail={authUser.email} />
        ) : (
          <div className="flex-1 flex overflow-hidden">
          {/* Contact List */}
          <div className={cn("w-full md:w-[400px] border-r border-[#E5E7EB] bg-white flex-col", selectedContact ? "hidden md:flex" : "flex")}>

            {/* Selection action bar */}
            {selectedIds.size > 0 && (
              <div className="relative border-b border-[#E5E7EB] bg-[#EEF2FF] px-4 py-2 flex items-center gap-3 flex-shrink-0">
                <button
                  type="button"
                  aria-label="Clear selection"
                  onClick={() => { setSelectedIds(new Set()); setLabelPickerOpen(false); }}
                  className="p-1 hover:bg-[#D1D5DB]/40 rounded text-[var(--brand-accent,#4F46E5)]"
                >
                  <X size={16} />
                </button>
                <span className="text-sm font-semibold text-[var(--brand-accent,#4F46E5)] flex-1">
                  {selectedIds.size} selected
                </span>
                {can('sms') && (
                <button
                  type="button"
                  onClick={openBulkSms}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 hover:bg-green-700 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <Send size={13} />
                  Send SMS
                </button>
                )}
                {can('rooms') && (
                <button
                  type="button"
                  onClick={() => openSlugModal(
                    contacts
                      .filter(c => selectedIds.has(c.id))
                      .map(c => c.emails?.[0]?.value)
                      .filter((e): e is string => !!e)
                  )}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <Video size={13} />
                  Add to Room
                </button>
                )}
                <button
                  type="button"
                  onClick={() => { setLabelPickerOpen(p => !p); setRemoveLabelPickerOpen(false); }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white text-xs font-semibold rounded-lg transition-colors"
                >
                  <Tag size={13} />
                  Add Label
                </button>
                <button
                  type="button"
                  onClick={() => { setRemoveLabelPickerOpen(p => !p); setLabelPickerOpen(false); }}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-[#D1D5DB] hover:bg-red-50 hover:text-red-600 hover:border-red-200 text-[#374151] text-xs font-semibold rounded-lg transition-colors"
                >
                  <X size={13} />
                  Remove Label
                </button>

                {/* Label picker dropdown (Add) */}
                {labelPickerOpen && (
                  <div className="absolute top-full left-0 right-0 z-30 bg-white border border-[#E5E7EB] shadow-xl rounded-b-2xl p-4">
                    <p className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-3">Existing labels</p>
                    <div className="flex flex-wrap gap-2 mb-4 max-h-40 overflow-y-auto">
                      {allLabels.length === 0 && (
                        <span className="text-xs text-[#9CA3AF]">No labels yet</span>
                      )}
                      {allLabels.map(label => (
                        <button
                          key={label}
                          type="button"
                          onClick={() => applyLabel(label)}
                          disabled={labelActionLoading}
                          className="px-3 py-1 bg-[#F3F4F6] hover:bg-[#EEF2FF] hover:text-[var(--brand-accent,#4F46E5)] text-[#4B5563] text-xs font-semibold rounded-full transition-colors disabled:opacity-50"
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">New label</p>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={newLabelInput}
                        onChange={e => setNewLabelInput(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && applyLabel(newLabelInput)}
                        placeholder="Label name..."
                        className="flex-1 px-3 py-2 bg-[#F9FAFB] border border-[#E5E7EB] rounded-lg text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={() => applyLabel(newLabelInput)}
                        disabled={!newLabelInput.trim() || labelActionLoading}
                        className="px-4 py-2 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white text-sm font-semibold rounded-lg disabled:opacity-50 transition-colors"
                      >
                        {labelActionLoading ? '...' : 'Apply'}
                      </button>
                    </div>
                  </div>
                )}

                {/* Label picker dropdown (Remove from selected) */}
                {removeLabelPickerOpen && (
                  <div className="absolute top-full left-0 right-0 z-30 bg-white border border-[#E5E7EB] shadow-xl rounded-b-2xl p-4">
                    <p className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider mb-3">
                      Remove label from {selectedIds.size} selected contact{selectedIds.size === 1 ? '' : 's'}
                    </p>
                    {selectedLabelsWithCounts.length === 0 ? (
                      <span className="text-xs text-[#9CA3AF]">Selected contacts have no labels.</span>
                    ) : (
                      <div className="flex flex-wrap gap-2 max-h-48 overflow-y-auto">
                        {selectedLabelsWithCounts.map(({ label, count }) => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => removeLabelFromSelected(label)}
                            disabled={labelActionLoading}
                            className="inline-flex items-center gap-1.5 px-3 py-1 bg-[#F3F4F6] hover:bg-red-50 hover:text-red-600 text-[#4B5563] text-xs font-semibold rounded-full transition-colors disabled:opacity-50"
                          >
                            <span>{label}</span>
                            <span className="text-[10px] opacity-70">({count})</span>
                            <X size={12} />
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Contact list (scrollable) */}
            <div className="flex-1 overflow-y-auto">
              {dbLoading ? (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center opacity-40">
                  <div className="w-8 h-8 border-2 border-[var(--brand-accent,#4F46E5)] border-t-transparent rounded-full animate-spin mb-4" />
                  <p className="text-sm font-medium">Loading contacts...</p>
                </div>
              ) : dbError ? (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center">
                  <p className="text-sm font-medium text-red-500">{dbError}</p>
                </div>
              ) : filteredContacts.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-full p-8 text-center opacity-40">
                  <User size={48} className="mb-4" />
                  <p className="text-sm font-medium">No contacts found</p>
                  <p className="text-xs mt-1">Import contacts or change your search.</p>
                </div>
              ) : (
                <div className="divide-y divide-[#F3F4F6]">
                  {/* Select all row */}
                  <div className="px-4 py-2 flex items-center gap-3 bg-[#F9FAFB]">
                    <button
                      type="button"
                      aria-label="Select all contacts"
                      onClick={() => toggleSelectAll(filteredContacts)}
                      className={cn(
                        "w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 transition-colors",
                        filteredContacts.every(c => selectedIds.has(c.id)) && filteredContacts.length > 0
                          ? "bg-[var(--brand-accent,#4F46E5)] border-[var(--brand-accent,#4F46E5)] text-white"
                          : "border-[#D1D5DB] hover:border-[var(--brand-accent,#4F46E5)]"
                      )}
                    >
                      {filteredContacts.every(c => selectedIds.has(c.id)) && filteredContacts.length > 0 && (
                        <Check size={12} />
                      )}
                    </button>
                    <span className="text-xs text-[#9CA3AF] font-medium">
                      Select all ({filteredContacts.length})
                    </span>
                  </div>

                  {(() => {
                    const recentEnd = filteredContacts.findIndex(c => !recentContacts[c.id]);
                    const hasRecent = recentEnd !== 0 && Object.keys(recentContacts).some(id => filteredContacts.find(c => c.id === id));
                    const splitAt = recentEnd === -1 ? filteredContacts.length : recentEnd;
                    return filteredContacts.map((contact, idx) => {
                      const isSelected = selectedIds.has(contact.id);
                      return (
                        <React.Fragment key={contact.id}>
                          {idx === 0 && hasRecent && (
                            <div className="px-4 pt-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-[#9CA3AF]">Recent</div>
                          )}
                          {hasRecent && idx === splitAt && (
                            <div className="px-4 pt-3 pb-1 text-[10px] font-bold uppercase tracking-widest text-[#9CA3AF] border-t border-[#F3F4F6]">All contacts</div>
                          )}
                          <button
                            type="button"
                            onClick={() => { setSelectedContactId(contact.id); if (searchQuery || activeLabel) markRecent(contact.id); }}
                            className={cn(
                              "w-full p-4 flex items-center gap-4 text-left transition-all hover:bg-[#F9FAFB]",
                              selectedContactId === contact.id && !isSelected && "bg-[#F3F4F6] border-l-4 border-l-[var(--brand-accent,#4F46E5)]",
                              isSelected && "bg-[#EEF2FF]"
                            )}
                          >
                            <div
                              role="checkbox"
                              aria-checked={isSelected}
                              aria-label={`Select ${contact.fullName}`}
                              onClick={e => toggleSelect(contact.id, e)}
                              className={cn(
                                "w-5 h-5 rounded border-2 flex items-center justify-center flex-shrink-0 cursor-pointer transition-colors",
                                isSelected
                                  ? "bg-[var(--brand-accent,#4F46E5)] border-[var(--brand-accent,#4F46E5)] text-white"
                                  : "border-[#D1D5DB] hover:border-[var(--brand-accent,#4F46E5)]"
                              )}
                            >
                              {isSelected && <Check size={12} />}
                            </div>
                            <div
                              className={cn(
                                "w-12 h-12 rounded-full flex items-center justify-center font-bold text-lg overflow-hidden flex-shrink-0 transition-colors",
                                isSelected
                                  ? "bg-[var(--brand-accent,#4F46E5)] text-white"
                                  : "bg-[#EEF2FF] text-[var(--brand-accent,#4F46E5)]"
                              )}
                            >
                              {isSelected ? (
                                <Check size={22} />
                              ) : contact.photo ? (
                                <img src={contact.photo} alt={contact.fullName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                              ) : (
                                contact.fullName.charAt(0).toUpperCase()
                              )}
                            </div>
                            <div className="min-w-0 flex-1">
                              <h3 className="font-semibold text-sm truncate">{contact.fullName}</h3>
                              <p className="text-xs text-[#6B7280] truncate">
                                {contact.phones[0]?.value || contact.emails[0]?.value || 'No contact info'}
                              </p>
                            </div>
                            <ChevronRight size={16} className="text-[#D1D5DB]" />
                          </button>
                        </React.Fragment>
                      );
                    });
                  })()}
                </div>
              )}
            </div>
          </div>

          {/* Contact Detail */}
          <div className={cn("flex-1 bg-white overflow-y-auto flex-col md:flex-row", selectedContact ? "flex" : "hidden md:flex")}>
            {selectedContact && (
              <div className="md:hidden sticky top-0 z-10 bg-white border-b border-[#E5E7EB] px-1 h-14 flex items-center flex-shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedContactId(null)}
                  className="h-11 px-2 flex items-center gap-1 text-[var(--brand-accent,#4F46E5)] font-semibold rounded-xl"
                >
                  <ChevronLeft size={22} />
                  Contacts
                </button>
              </div>
            )}
            <AnimatePresence mode="wait">
              {selectedContact ? (
                <motion.div
                  key={selectedContact.id}
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -10 }}
                  className="w-full max-w-3xl mx-auto p-4 pb-8 md:p-12"
                >
                  <div className="flex flex-col md:flex-row items-stretch md:items-start justify-between gap-4 mb-6 md:mb-12">
                    <div className="flex items-center gap-4 md:gap-8">
                      <div
                        className="relative w-20 h-20 md:w-32 md:h-32 flex-shrink-0 rounded-3xl bg-[#EEF2FF] flex items-center justify-center text-[var(--brand-accent,#4F46E5)] font-bold text-2xl md:text-4xl overflow-hidden shadow-lg border-4 border-white cursor-pointer group"
                        onClick={() => { if (can('photo')) photoInputRef.current?.click(); }}
                        onDragOver={e => e.preventDefault()}
                        onDrop={e => {
                          e.preventDefault();
                          if (!can('photo')) return;
                          const file = e.dataTransfer.files[0];
                          if (file) { handlePhotoUpload(file, selectedContact.id); return; }
                          // Cross-tab drop from photos app — URL in text/uri-list
                          const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
                          if (url) handlePhotoUrl(url, selectedContact.id);
                        }}
                        title="Click, drag & drop, or paste an image"
                      >
                        {photoUploading ? (
                          <div className="w-8 h-8 border-2 border-[var(--brand-accent,#4F46E5)] border-t-transparent rounded-full animate-spin" />
                        ) : selectedContact.photo ? (
                          <img src={selectedContact.photo} alt={selectedContact.fullName} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : (
                          selectedContact.fullName.charAt(0).toUpperCase()
                        )}
                        {!photoUploading && (
                          <div className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1">
                            <Upload size={20} className="text-white" />
                            <span className="text-white text-[10px] font-semibold text-center leading-tight px-1">Click, drop<br/>or paste</span>
                          </div>
                        )}
                      </div>
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        ref={photoInputRef}
                        aria-label="Upload contact photo"
                        onChange={e => { const f = e.target.files?.[0]; if (f) handlePhotoUpload(f, selectedContact.id); e.target.value = ''; }}
                      />
                      <div>
                        <h2 className="text-2xl md:text-3xl font-bold tracking-tight mb-1 md:mb-2 break-words">{selectedContact.fullName}</h2>
                        {selectedContact.nickname && (
                          <p className="text-lg text-[#6B7280] mb-4">"{selectedContact.nickname}"</p>
                        )}
                        <div className="relative flex flex-wrap items-center gap-2">
                          {selectedContact.labels.map(label => (
                            <span
                              key={label}
                              className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 bg-[#F3F4F6] text-[#4B5563] text-xs font-semibold rounded-full uppercase tracking-wider"
                            >
                              <span>{label}</span>
                              <button
                                type="button"
                                aria-label={`Remove label ${label}`}
                                title={`Remove "${label}"`}
                                disabled={labelActionLoading}
                                onClick={() => removeLabelFromContact(selectedContact, label)}
                                className="p-0.5 rounded-full text-[#6B7280] hover:bg-red-100 hover:text-red-600 transition-colors disabled:opacity-50"
                              >
                                <X size={12} />
                              </button>
                            </span>
                          ))}
                          <button
                            type="button"
                            onClick={() => setContactLabelPopoverOpen(p => !p)}
                            disabled={labelActionLoading}
                            className="inline-flex items-center gap-1 px-2.5 py-1 border border-dashed border-[#D1D5DB] hover:border-[var(--brand-accent,#4F46E5)] hover:text-[var(--brand-accent,#4F46E5)] text-[#6B7280] text-xs font-semibold rounded-full transition-colors disabled:opacity-50"
                          >
                            <Plus size={12} />
                            <span>Label</span>
                          </button>

                          {contactLabelPopoverOpen && (
                            <div className="absolute left-0 top-full mt-2 z-30 w-72 max-w-[calc(100vw-2rem)] bg-white border border-[#E5E7EB] shadow-xl rounded-xl p-3">
                              <div className="flex items-center justify-between mb-2">
                                <span className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-wider">Add label</span>
                                <button
                                  type="button"
                                  aria-label="Close label picker"
                                  onClick={() => setContactLabelPopoverOpen(false)}
                                  className="p-0.5 text-[#9CA3AF] hover:text-[#4B5563] rounded"
                                >
                                  <X size={14} />
                                </button>
                              </div>
                              <div className="flex gap-1.5 mb-2.5">
                                <input
                                  type="text"
                                  value={contactLabelInput}
                                  onChange={e => setContactLabelInput(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      addLabelToContact(selectedContact, contactLabelInput);
                                    }
                                  }}
                                  placeholder="Type or pick a label..."
                                  className="flex-1 min-w-0 px-2.5 py-1.5 bg-[#F9FAFB] border border-[#E5E7EB] rounded-lg text-xs focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={() => addLabelToContact(selectedContact, contactLabelInput)}
                                  disabled={!cleanContactLabel(contactLabelInput) || labelActionLoading}
                                  className="px-3 py-1.5 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white text-xs font-semibold rounded-lg disabled:opacity-50 transition-colors"
                                >
                                  Add
                                </button>
                              </div>
                              {(() => {
                                const existingLow = new Set(selectedContact.labels.map(l => l.toLowerCase()));
                                const filter = contactLabelInput.trim().toLowerCase();
                                const suggestions = allLabels.filter(
                                  l => !existingLow.has(l.toLowerCase()) && (!filter || l.toLowerCase().includes(filter)),
                                );
                                if (suggestions.length === 0) return null;
                                return (
                                  <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto pt-1 border-t border-[#F3F4F6]">
                                    {suggestions.map(label => (
                                      <button
                                        key={label}
                                        type="button"
                                        disabled={labelActionLoading}
                                        onClick={() => addLabelToContact(selectedContact, label)}
                                        className="px-2.5 py-1 bg-[#F3F4F6] hover:bg-[#EEF2FF] hover:text-[var(--brand-accent,#4F46E5)] text-[#4B5563] text-xs font-medium rounded-full transition-colors"
                                      >
                                        + {label}
                                      </button>
                                    ))}
                                  </div>
                                );
                              })()}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {can('logs') && (
                      <button
                        type="button"
                        onClick={() => openLogModal(selectedContact)}
                        className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-lg text-sm font-medium transition-colors"
                        title="Log Interaction"
                      >
                        <MessageSquare size={16} />
                        <span>Log</span>
                      </button>
                      )}
                      {can('logs') && (
                      <button
                        type="button"
                        onClick={() => openLogModal(selectedContact, 'Note')}
                        className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-amber-500 hover:bg-amber-600 text-white rounded-lg text-sm font-medium transition-colors"
                        title="Add a note"
                      >
                        <StickyNote size={16} />
                        <span>Note</span>
                      </button>
                      )}
                      {can('sms') && selectedContact.phones && selectedContact.phones.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openSmsModal(selectedContact)}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-green-600 hover:bg-green-700 text-white rounded-lg text-sm font-medium transition-colors"
                          title="Send SMS"
                        >
                          <Send size={16} />
                          <span>SMS</span>
                        </button>
                      )}
                      {can('email') && selectedContact.emails && selectedContact.emails.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setEmailContact(selectedContact)}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-orange-600 hover:bg-orange-700 text-white rounded-lg text-sm font-medium transition-colors"
                          title="Send e-mail"
                        >
                          <Mail size={16} />
                          <span>E-mail</span>
                        </button>
                      )}
                      {can('rooms') && selectedContact.emails && selectedContact.emails.length > 0 && (
                        <button
                          type="button"
                          onClick={() => openSlugModal([selectedContact.emails[0].value])}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-sky-600 hover:bg-sky-700 text-white rounded-lg text-sm font-medium transition-colors"
                          title="Add to RealTime room"
                        >
                          <Video size={16} />
                          <span>Add to Room</span>
                        </button>
                      )}
                      {can('register_user') && authUser?.role === 'Superadmin' && selectedContact.emails && selectedContact.emails.length > 0 && (
                        <button
                          type="button"
                          onClick={() => setRegisterContact(selectedContact)}
                          className="flex items-center gap-1.5 px-3 py-2 min-h-11 md:min-h-0 bg-violet-600 hover:bg-violet-700 text-white rounded-lg text-sm font-medium transition-colors"
                          title="Register as Vegvisr user"
                        >
                          <UserPlus size={16} />
                          <span>Register user</span>
                        </button>
                      )}
                      {can('logs') && (
                      <button
                        type="button"
                        onClick={() => openLogHistory(selectedContact)}
                        className="p-2 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280] transition-colors"
                        title="View Log History"
                      >
                        <Clock size={20} />
                      </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditModal(selectedContact)}
                        className="p-2 hover:bg-blue-50 hover:text-blue-600 rounded-lg text-[#6B7280] transition-colors"
                        title="Edit Contact"
                      >
                        <FileText size={20} />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteContact(selectedContact.id)}
                        className="p-2 hover:bg-red-50 hover:text-red-600 rounded-lg text-[#6B7280] transition-colors"
                        title="Delete Contact"
                      >
                        <Trash2 size={20} />
                      </button>
                      <button type="button" aria-label="More options" className="p-2 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280]">
                        <MoreVertical size={20} />
                      </button>
                    </div>
                  </div>

                  {upcomingEvents.length > 0 && (
                    <div className="mb-8 space-y-3">
                      <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-3">Upcoming Events</h4>
                      {upcomingEvents.map(ev => {
                        const title = ev.notes.split('\n')[0] || ev.contact_type;
                        const locLine = ev.notes.split('\n').find(l => l.startsWith('📍'));
                        const zoomMatch = ev.notes.match(/https:\/\/zoom\.us\/[^\s<"]+/);
                        const dt = new Date(ev.logged_at);
                        return (
                          <div key={ev.id} className="flex items-start gap-4 border border-[#E5E7EB] rounded-2xl p-4 bg-white">
                            <div className="w-10 h-10 rounded-xl bg-sky-50 flex items-center justify-center text-sky-600 shrink-0">
                              <Calendar size={18} />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-semibold text-[#111827] truncate">{title}</p>
                              <p className="text-xs text-[#6B7280] mt-0.5">
                                {dt.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}
                                {' · '}
                                {dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                              </p>
                              {locLine && !zoomMatch && (
                                <p className="text-xs text-[#6B7280] mt-1">{locLine}</p>
                              )}
                              {zoomMatch && (
                                <a
                                  href={zoomMatch[0]}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-sky-600 hover:text-sky-700 font-medium mt-1"
                                >
                                  📍 Join Zoom
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 md:gap-12">
                    <div className="space-y-10">
                      <section>
                        <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-3">Contact Information</h4>
                        <div className="space-y-6">
                          {selectedContact.phones.map((phone, i) => (
                            <div key={i} className="flex items-center gap-4 group">
                              <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors">
                                <Phone size={18} />
                              </div>
                              <div>
                                <p className="text-sm font-semibold">{phone.value}</p>
                                <p className="text-xs text-[#9CA3AF]">{phone.label}</p>
                              </div>
                            </div>
                          ))}
                          {selectedContact.emails.map((email, i) => (
                            <div key={i} className="flex items-center gap-4 group">
                              <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors">
                                <Mail size={18} />
                              </div>
                              <div>
                                <p className="text-sm font-semibold">{email.value}</p>
                                <p className="text-xs text-[#9CA3AF]">{email.label}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      </section>

                      {(selectedContact.organization.name || selectedContact.organization.title) && (
                        <section>
                          <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-6">Work</h4>
                          <div className="flex items-center gap-4 group">
                            <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors">
                              <Briefcase size={18} />
                            </div>
                            <div>
                              <p className="text-sm font-semibold">
                                {selectedContact.organization.title}
                                {selectedContact.organization.name && ` at ${selectedContact.organization.name}`}
                              </p>
                              <p className="text-xs text-[#9CA3AF]">{selectedContact.organization.department || 'Organization'}</p>
                            </div>
                          </div>
                        </section>
                      )}

                      {selectedContact.websites.length > 0 && (
                        <section>
                          <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-6">Websites</h4>
                          <div className="space-y-4">
                            {selectedContact.websites.map((site, i) => (
                              <a
                                key={i}
                                href={site.value.startsWith('http') ? site.value : `https://${site.value}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center gap-4 group hover:opacity-80 transition-opacity"
                              >
                                <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors">
                                  <Globe size={18} />
                                </div>
                                <div className="flex items-center gap-2">
                                  <p className="text-sm font-semibold">{site.value}</p>
                                  <ExternalLink size={14} className="text-[#9CA3AF]" />
                                </div>
                              </a>
                            ))}
                          </div>
                        </section>
                      )}
                    </div>

                    <div className="space-y-10">
                      {selectedContact.addresses.length > 0 && (
                        <section>
                          <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-6">Addresses</h4>
                          <div className="space-y-6">
                            {selectedContact.addresses.map((addr, i) => (
                              <div key={i} className="flex items-start gap-4 group">
                                <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors flex-shrink-0">
                                  <MapPin size={18} />
                                </div>
                                <div>
                                  <p className="text-sm font-semibold whitespace-pre-line">{addr.formatted}</p>
                                  <p className="text-xs text-[#9CA3AF] mt-1">{addr.label}</p>
                                </div>
                              </div>
                            ))}
                          </div>
                        </section>
                      )}

                      {(selectedContact.birthday || selectedContact.notes) && (
                        <section>
                          <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-6">Other Details</h4>
                          <div className="space-y-6">
                            {selectedContact.birthday && (
                              <div className="flex items-center gap-4 group">
                                <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors">
                                  <Calendar size={18} />
                                </div>
                                <div>
                                  <p className="text-sm font-semibold">{selectedContact.birthday}</p>
                                  <p className="text-xs text-[#9CA3AF]">Birthday</p>
                                </div>
                              </div>
                            )}
                            {selectedContact.notes && (
                              <div className="flex items-start gap-4 group">
                                <div className="w-10 h-10 rounded-xl bg-[#F3F4F6] flex items-center justify-center text-[#6B7280] group-hover:bg-[#EEF2FF] group-hover:text-[var(--brand-accent,#4F46E5)] transition-colors flex-shrink-0">
                                  <FileText size={18} />
                                </div>
                                <div>
                                  <p className="text-sm text-[#4B5563] leading-relaxed italic">"{selectedContact.notes}"</p>
                                  <p className="text-xs text-[#9CA3AF] mt-1">Notes</p>
                                </div>
                              </div>
                            )}
                          </div>
                        </section>
                      )}

                      {can('reports') && (
                      <section>
                        <h4 className="text-[11px] font-bold text-[#9CA3AF] uppercase tracking-widest mb-6">Client Report</h4>
                        <div className="space-y-4">
                          <div>
                            <label className="block text-xs font-semibold text-[#6B7280] mb-2">Meeting quality</label>
                            <select
                              value={selectedContact.meetingQuality ?? ''}
                              onChange={e => updateReportContact(selectedContact.id, { meetingQuality: e.target.value ? Number(e.target.value) : null })}
                              className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] bg-white"
                            >
                              <option value="">Unset</option>
                              <option value="5">5 - Meeting Canceled</option>
                              <option value="4">4 - Good flow and happy client</option>
                              <option value="3">3 - Solid meeting</option>
                              <option value="2">2 - Needs attention</option>
                              <option value="1">1 - Mentor needs manager support</option>
                              <option value="0">0 - No Show</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#6B7280] mb-2">Reminder sent</label>
                            <input
                              type="date"
                              value={selectedContact.reminderSentAt ? selectedContact.reminderSentAt.slice(0, 10) : ''}
                              onChange={e => updateReportContact(selectedContact.id, { reminderSentAt: e.target.value })}
                              className="w-full px-3 py-2 rounded-xl border border-[#E5E7EB] bg-white"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-[#6B7280] mb-2">Critical note</label>
                            <textarea
                              value={selectedContact.criticalNote}
                              onChange={e => updateReportContact(selectedContact.id, { criticalNote: e.target.value })}
                              placeholder="Client out of the loop, follow-up context, or escalation note"
                              className="w-full px-3 py-3 rounded-xl border border-[#E5E7EB] bg-white min-h-[110px]"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() => saveReportFields(selectedContact)}
                            className="w-full sm:w-auto h-12 sm:h-auto px-4 py-2 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-xl text-sm font-medium transition-colors disabled:opacity-50"
                            disabled={reportSavingContactId === selectedContact.id}
                          >
                            {reportSavingContactId === selectedContact.id ? 'Saving…' : 'Save report fields'}
                          </button>
                          <button
                            type="button"
                            onClick={() => openReportSend(selectedContact)}
                            className="w-full sm:w-auto h-12 sm:h-auto mt-2 sm:mt-0 sm:ml-2 px-4 py-2 bg-[#059669] hover:bg-[#047857] text-white rounded-xl text-sm font-medium transition-colors"
                          >
                            Send rapport
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingReports({ emails: selectedContact.emails.map(e => e.value).filter(Boolean) })}
                            className="w-full sm:w-auto h-12 sm:h-auto mt-2 sm:mt-0 sm:ml-2 px-4 py-2 border border-[#059669] text-[#047857] hover:bg-[#ECFDF5] rounded-xl text-sm font-medium transition-colors"
                          >
                            Venter på rapport
                          </button>
                          <button
                            type="button"
                            onClick={() => setEndreDeltakerContact(selectedContact)}
                            className="w-full sm:w-auto h-12 sm:h-auto mt-2 sm:mt-0 sm:ml-2 px-4 py-2 border border-[#4F46E5] text-[#4338CA] hover:bg-[#EEF2FF] rounded-xl text-sm font-medium transition-colors"
                          >
                            Endre deltaker
                          </button>
                          {lastReportLog?.rapport_sendt_at && (
                            <p className="text-xs text-[#6B7280]">
                              Rapport sist sendt {new Date(lastReportLog.rapport_sendt_at).toLocaleString()}
                              {lastReportLog.coaching_id ? ` · samtale #${lastReportLog.coaching_id}` : ''}
                              {lastReportLog.status ? ` · ${lastReportLog.status}` : ''}
                              {lastReportLog.utfall ? ` / ${lastReportLog.utfall}` : ''}
                            </p>
                          )}
                        </div>
                      </section>
                      )}
                    </div>
                  </div>
                </motion.div>
              ) : (
                <div className="flex-1 flex flex-col items-center justify-center text-center p-12 opacity-20">
                  <User size={120} className="mb-6" />
                  <h2 className="text-2xl font-bold">Select a contact</h2>
                  <p className="max-w-xs mt-2">Choose a contact from the list to view their full details.</p>
                </div>
              )}
            </AnimatePresence>
          </div>
        </div>
        )}
        {/* Phone tab bar: the view switcher lives here below md */}
        {!(activeView === 'contacts' && selectedContact) && (
        <nav aria-label="Views" className="md:hidden flex-shrink-0 bg-white border-t border-[#E5E7EB] flex pb-[env(safe-area-inset-bottom)]">
          {([
            { view: 'contacts' as const, label: 'Contacts', Icon: Users, show: true },
            { view: 'calendar' as const, label: 'Day', Icon: Calendar, show: can('calendar') },
            { view: 'analytics' as const, label: 'Analytics', Icon: BarChart3, show: can('analytics') },
            { view: 'reports' as const, label: 'Reports', Icon: FileText, show: can('reports') },
          ]).filter(t => t.show).map(({ view, label, Icon }) => (
            <button
              key={view}
              type="button"
              aria-current={activeView === view ? 'page' : undefined}
              onClick={() => switchView(view)}
              className={cn(
                "flex-1 h-16 flex flex-col items-center justify-center gap-1 text-xs font-semibold",
                activeView === view ? "text-[var(--brand-accent,#4F46E5)]" : "text-[#6B7280]"
              )}
            >
              <Icon size={22} />
              {label}
            </button>
          ))}
        </nav>
        )}
      </main>

      {/* Error Notification */}
      <AnimatePresence>
        {(importing || importNotice) && !error && (
          <div className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[100] bg-[#111827] text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3">
            <span className="text-sm font-medium">
              {importing
                ? (importProgress ? `Importing ${importProgress.done} of ${importProgress.total}…` : 'Reading file…')
                : importNotice}
            </span>
            {!importing && <X size={18} className="cursor-pointer" onClick={() => setImportNotice(null)} />}
          </div>
        )}
        {error && (
          <motion.div
            initial={{ opacity: 0, y: 50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 50 }}
            className="fixed bottom-8 left-1/2 -translate-x-1/2 z-[100] bg-red-600 text-white px-6 py-3 rounded-2xl shadow-2xl flex items-center gap-3"
          >
            <X size={20} className="cursor-pointer" onClick={() => setError(null)} />
            <span className="text-sm font-medium">{error}</span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* E-mail Modal */}
      <AnimatePresence>
        {emailContact && (
          <EmailModal
            contact={emailContact}
            onClose={() => setEmailContact(null)}
            templatesTableId={emailTemplatesTableId}
            templates={emailTemplates}
            onTemplatesChange={setEmailTemplates}
          />
        )}
      </AnimatePresence>

      {/* SMS Modal */}
      <AnimatePresence>
        {isSmsModalOpen && smsContact && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeSmsModal}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">Send SMS</h2>
                    <p className="text-sm text-[#6B7280] mt-1">{smsContact.fullName}</p>
                  </div>
                  <button type="button" aria-label="Close" onClick={closeSmsModal} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                    <X size={20} />
                  </button>
                </div>

                {/* Phone number selector */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Phone Number</label>
                  {smsContact.phones && smsContact.phones.length > 1 ? (
                    <select
                      value={smsPhoneNumber}
                      onChange={e => setSmsPhoneNumber(e.target.value)}
                      className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                    >
                      {smsContact.phones.map((phone, i) => (
                        <option key={i} value={phone.value}>
                          {phone.label}: {phone.value}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="tel"
                      value={smsPhoneNumber}
                      onChange={e => setSmsPhoneNumber(e.target.value)}
                      className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                      placeholder="+47 XXX XX XXX"
                    />
                  )}
                </div>

                {/* Templates picker */}
                {smsTemplates.length > 0 && (
                  <div className="mb-5">
                    <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Templates</label>
                    <select
                      onChange={e => {
                        const template = smsTemplates.find(t => t.id === e.target.value);
                        if (template) setSmsMessage(template.message);
                        e.target.value = '';
                      }}
                      defaultValue=""
                      className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                    >
                      <option value="">Load a template...</option>
                      {smsTemplates.map(t => (
                        <option key={t.id} value={t.id}>{t.name}</option>
                      ))}
                    </select>
                  </div>
                )}

                {/* Message */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Message</label>
                  <textarea
                    value={smsMessage}
                    onChange={e => setSmsMessage(e.target.value)}
                    placeholder="Type your message here..."
                    rows={5}
                    className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none resize-none"
                  />
                  <p className="text-xs text-[#9CA3AF] mt-1">{smsMessage.length} characters</p>
                </div>

                {/* Save template UI */}
                {showSaveTemplate && (
                  <div className="mb-5 p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl">
                    <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Template Name</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={templateName}
                        onChange={e => setTemplateName(e.target.value)}
                        placeholder="e.g., Greeting"
                        className="flex-1 p-2 bg-white border border-[#E5E7EB] rounded-lg text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                      />
                      <button
                        type="button"
                        onClick={async () => {
                          if (!templateName.trim() || !smsTemplatesTableId) return;
                          try {
                            await saveSmsTemplate(smsTemplatesTableId, templateName, smsMessage);
                            const updated = await getSmsTemplates(smsTemplatesTableId);
                            setSmsTemplates(updated);
                            setTemplateName('');
                            setShowSaveTemplate(false);
                          } catch (err) {
                            setSmsError(err instanceof Error ? err.message : 'Failed to save template');
                          }
                        }}
                        className="px-3 py-2 bg-[var(--brand-accent,#4F46E5)] text-white rounded-lg text-sm font-semibold hover:bg-indigo-700 transition-colors"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowSaveTemplate(false);
                          setTemplateName('');
                        }}
                        className="px-3 py-2 bg-white border border-[#E5E7EB] text-[#6B7280] rounded-lg text-sm font-semibold hover:bg-[#F3F4F6] transition-colors"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}

                {/* Error */}
                {smsError && (
                  <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                    {smsError}
                  </div>
                )}

                {/* Success */}
                {smsSuccess && (
                  <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                    ✓ SMS sent successfully!
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={closeSmsModal}
                    className="px-4 py-3 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-xl text-sm font-semibold transition-colors disabled:opacity-50"
                    disabled={smsSubmitting || showSaveTemplate}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSaveTemplate(!showSaveTemplate)}
                    disabled={!smsMessage.trim() || showSaveTemplate}
                    className="px-4 py-3 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-xl text-sm font-semibold transition-colors disabled:opacity-50"
                  >
                    Save Template
                  </button>
                  <button
                    type="button"
                    onClick={handleSendSms}
                    disabled={smsSubmitting || !smsMessage.trim() || !smsPhoneNumber.trim() || showSaveTemplate}
                    className="flex-1 px-4 py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                  >
                    {smsSubmitting ? (
                      <>
                        <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        Sending...
                      </>
                    ) : (
                      <>
                        <Send size={16} />
                        Send SMS
                      </>
                    )}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Bulk SMS Modal */}
      <AnimatePresence>
        {isBulkSmsOpen && (() => {
          const recipients = contacts.filter(c => selectedIds.has(c.id) && c.phones?.[0]?.value);
          const skipped = selectedIds.size - recipients.length;
          return (
            <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={closeBulkSms}
                className="absolute inset-0 bg-black/40 backdrop-blur-sm"
              />
              <motion.div
                initial={{ opacity: 0, scale: 0.95, y: 20 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.95, y: 20 }}
                className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
              >
                <div className="p-8">
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <h2 className="text-xl font-bold tracking-tight">Send SMS to list</h2>
                      <p className="text-sm text-[#6B7280] mt-1">
                        {recipients.length} recipient{recipients.length === 1 ? '' : 's'} with a phone number
                      </p>
                    </div>
                    <button type="button" aria-label="Close" onClick={closeBulkSms} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                      <X size={20} />
                    </button>
                  </div>

                  {skipped > 0 && (
                    <div className="mb-5 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-700">
                      {skipped} selected contact{skipped === 1 ? '' : 's'} without a phone number will be skipped. SMS goes to each recipient's primary number.
                    </div>
                  )}

                  {/* Templates picker */}
                  {smsTemplates.length > 0 && (
                    <div className="mb-5">
                      <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Templates</label>
                      <select
                        onChange={e => {
                          const template = smsTemplates.find(t => t.id === e.target.value);
                          if (template) setBulkSmsMessage(template.message);
                          e.target.value = '';
                        }}
                        defaultValue=""
                        className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                      >
                        <option value="">Load a template...</option>
                        {smsTemplates.map(t => (
                          <option key={t.id} value={t.id}>{t.name}</option>
                        ))}
                      </select>
                    </div>
                  )}

                  {/* Message */}
                  <div className="mb-5">
                    <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Message</label>
                    <textarea
                      value={bulkSmsMessage}
                      onChange={e => setBulkSmsMessage(e.target.value)}
                      placeholder="Type the message sent to everyone in the list..."
                      rows={5}
                      disabled={bulkSmsSubmitting}
                      className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none resize-none disabled:opacity-60"
                    />
                    <p className="text-xs text-[#9CA3AF] mt-1">{bulkSmsMessage.length} characters</p>
                  </div>

                  {/* Progress */}
                  {bulkSmsSubmitting && bulkSmsProgress.total > 0 && (
                    <div className="mb-4">
                      <div className="flex justify-between text-xs text-[#6B7280] mb-1">
                        <span>Sending…</span>
                        <span>{bulkSmsProgress.current} / {bulkSmsProgress.total}</span>
                      </div>
                      <div className="w-full h-2 bg-[#F3F4F6] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-green-600 transition-all"
                          style={{ width: `${bulkSmsProgress.total ? (bulkSmsProgress.current / bulkSmsProgress.total) * 100 : 0}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Error */}
                  {bulkSmsError && (
                    <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                      {bulkSmsError}
                    </div>
                  )}

                  {/* Result */}
                  {bulkSmsResult && (
                    <div className="mb-4 space-y-2">
                      <div className="p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                        ✓ Sent to {bulkSmsResult.sent} of {bulkSmsProgress.total} recipient{bulkSmsProgress.total === 1 ? '' : 's'}.
                      </div>
                      {bulkSmsResult.failed.length > 0 && (
                        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700">
                          <p className="font-semibold mb-1">Failed ({bulkSmsResult.failed.length}):</p>
                          <ul className="list-disc list-inside space-y-0.5">
                            {bulkSmsResult.failed.map((f, i) => (
                              <li key={i}>{f.name} — {f.reason}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Actions */}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={closeBulkSms}
                      disabled={bulkSmsSubmitting}
                      className="px-4 py-3 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-xl text-sm font-semibold transition-colors disabled:opacity-50"
                    >
                      {bulkSmsResult ? 'Close' : 'Cancel'}
                    </button>
                    {!bulkSmsResult && (
                      <button
                        type="button"
                        onClick={handleSendBulkSms}
                        disabled={bulkSmsSubmitting || !bulkSmsMessage.trim() || recipients.length === 0}
                        className="flex-1 px-4 py-3 bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                      >
                        {bulkSmsSubmitting ? (
                          <>
                            <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                            Sending…
                          </>
                        ) : (
                          <>
                            <Send size={16} />
                            Send to {recipients.length}
                          </>
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </motion.div>
            </div>
          );
        })()}

        {/* Add to RealTime Room Slug Modal */}
        {isSlugModalOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeSlugModal}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">Add to RealTime room</h2>
                    <p className="text-sm text-[#6B7280] mt-1">
                      {slugEmails.length} email{slugEmails.length === 1 ? '' : 's'} to add to a room's approved list
                    </p>
                  </div>
                  <button type="button" aria-label="Close" onClick={closeSlugModal} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                    <X size={20} />
                  </button>
                </div>

                {/* Emails being added */}
                {slugEmails.length > 0 && (
                  <div className="mb-5 flex flex-wrap gap-2">
                    {slugEmails.map(e => (
                      <span key={e} className="px-2.5 py-1 bg-[#F3F4F6] text-[#4B5563] text-xs font-medium rounded-full">{e}</span>
                    ))}
                  </div>
                )}
                {slugEmails.length === 0 && (
                  <div className="mb-5 p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-700">
                    None of the selected contacts have an email address. Only primary emails are used.
                  </div>
                )}

                {/* Slug picker */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Room slug</label>
                  {slugsLoading ? (
                    <div className="flex items-center gap-2 text-sm text-[#6B7280] py-2">
                      <span className="w-4 h-4 border-2 border-[#9CA3AF] border-t-transparent rounded-full animate-spin" />
                      Loading your room slugs…
                    </div>
                  ) : slugs.length === 0 && !slugsError ? (
                    <p className="text-sm text-[#6B7280] py-2">You have no room slugs. Create one in the RealTime app first.</p>
                  ) : (
                    <select
                      value={selectedSlugId}
                      onChange={e => setSelectedSlugId(e.target.value)}
                      disabled={slugSubmitting || !!slugResult}
                      className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none disabled:opacity-60"
                    >
                      <option value="">Select a room slug…</option>
                      {slugs.map(s => (
                        <option key={s.id} value={s.id}>/{s.slug} ({s.allowedEmails.length} allowed)</option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Error */}
                {slugsError && (
                  <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                    {slugsError}
                  </div>
                )}

                {/* Result */}
                {slugResult && (
                  <div className="mb-4 p-3 bg-green-50 border border-green-200 rounded-lg text-sm text-green-700">
                    ✓ /{slugResult.slug}: added {slugResult.added} email{slugResult.added === 1 ? '' : 's'}
                    {slugResult.alreadyPresent > 0 && `, ${slugResult.alreadyPresent} already on the list`}.
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={closeSlugModal}
                    disabled={slugSubmitting}
                    className="px-4 py-3 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-xl text-sm font-semibold transition-colors disabled:opacity-50"
                  >
                    {slugResult ? 'Close' : 'Cancel'}
                  </button>
                  {!slugResult && (
                    <button
                      type="button"
                      onClick={handleAddToSlug}
                      disabled={slugSubmitting || slugsLoading || !selectedSlugId || slugEmails.length === 0}
                      className="flex-1 px-4 py-3 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                    >
                      {slugSubmitting ? (
                        <>
                          <span className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          Adding…
                        </>
                      ) : (
                        <>
                          <Video size={16} />
                          Add to list
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Log Interaction Modal */}
      <AnimatePresence>
        {isLogModalOpen && logContact && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={closeLogModal}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <div>
                    <h2 className="text-xl font-bold tracking-tight">{logType === 'Note' ? 'Add Note' : 'Log Interaction'}</h2>
                    <p className="text-sm text-[#6B7280] mt-1">{logContact.fullName}</p>
                  </div>
                  <button type="button" aria-label="Close" onClick={closeLogModal} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                    <X size={20} />
                  </button>
                </div>

                {/* Type selector */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Interaction Type</label>
                  <div className="flex flex-wrap gap-2">
                    {['Meeting', 'Phone Call', 'Zoom', 'Email', 'Message', 'Note', 'Other'].map(type => (
                      <button
                        key={type}
                        type="button"
                        onClick={() => setLogType(type)}
                        className={cn(
                          "px-3 py-1.5 rounded-full text-sm font-medium transition-colors",
                          logType === type
                            ? "bg-[var(--brand-accent,#4F46E5)] text-white"
                            : "bg-[#F3F4F6] text-[#4B5563] hover:bg-[#EEF2FF] hover:text-[var(--brand-accent,#4F46E5)]"
                        )}
                      >
                        {type}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Notes */}
                <div className="mb-5">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Notes</label>
                  <textarea
                    value={logNotes}
                    onChange={e => setLogNotes(e.target.value)}
                    placeholder={logType === 'Note' ? 'Write the note...' : 'Describe the interaction...'}
                    rows={4}
                    className="w-full p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none resize-none"
                  />
                </div>

                {/* Voice recording */}
                <div className="mb-6">
                  <label className="block text-xs font-bold text-[#9CA3AF] uppercase tracking-wider mb-2">Voice Recording</label>
                  <div className="flex items-center gap-3 flex-wrap">
                    {!isRecording ? (
                      <button
                        type="button"
                        onClick={startVoiceRecording}
                        className="flex items-center gap-2 px-4 py-2 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-lg text-sm font-medium transition-colors"
                      >
                        <Mic size={16} />
                        Start Recording
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={stopVoiceRecording}
                        className="flex items-center gap-2 px-4 py-2 bg-red-500 hover:bg-red-600 text-white rounded-lg text-sm font-medium transition-colors animate-pulse"
                      >
                        <MicOff size={16} />
                        Stop
                      </button>
                    )}
                    {uploading && (
                      <span className="text-xs text-[#9CA3AF] flex items-center gap-1.5">
                        <span className="w-3 h-3 border border-[var(--brand-accent,#4F46E5)] border-t-transparent rounded-full animate-spin inline-block" />
                        Uploading...
                      </span>
                    )}
                    {recordingStatus && !uploading && (
                      <span className="text-xs text-[#9CA3AF]">{recordingStatus}</span>
                    )}
                  </div>
                  {audioUrl && (
                    <audio controls src={audioUrl} className="mt-3 w-full h-8" />
                  )}
                  {recordingUrl && (
                    <p className="mt-1 text-xs text-emerald-600">Recording will be saved with this log. Transcription available later from history.</p>
                  )}
                </div>

                {/* Actions */}
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={closeLogModal}
                    className="flex-1 py-3 px-4 bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] rounded-xl font-medium transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={submitLog}
                    disabled={!logType || logSubmitting || (logType === 'Note' && !logNotes.trim() && !recordingUrl)}
                    className="flex-1 py-3 px-4 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-xl font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {logSubmitting ? 'Saving...' : logType === 'Note' ? 'Save Note' : 'Save Log'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Log History Modal */}
      <AnimatePresence>
        {isLogHistoryOpen && logContact && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsLogHistoryOpen(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-lg bg-white rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[80vh] max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="p-6 border-b border-[#E5E7EB] flex items-center justify-between flex-shrink-0">
                <div>
                  <h2 className="text-xl font-bold tracking-tight">Interaction History</h2>
                  <p className="text-sm text-[#6B7280] mt-1">{logContact.fullName}</p>
                </div>
                <button type="button" aria-label="Close" onClick={() => setIsLogHistoryOpen(false)} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                  <X size={20} />
                </button>
              </div>
              <div className="px-6 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-center gap-3 flex-shrink-0">
                <span className="inline-flex items-center px-3 py-1.5 rounded-full bg-[var(--brand-accent,#4F46E5)] text-white text-sm font-semibold">
                  {contactLogs.length}
                </span>
                <span className="text-sm text-[#6B7280]">
                  {contactLogs.length === 1 ? 'interaction' : 'interactions'}
                </span>
              </div>
              <div className="flex-1 overflow-y-auto p-6">
                {logsLoading ? (
                  <div className="flex items-center justify-center py-12 opacity-40">
                    <div className="w-6 h-6 border-2 border-[var(--brand-accent,#4F46E5)] border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : contactLogs.length === 0 ? (
                  <div className="text-center py-12 opacity-40">
                    <Clock size={48} className="mx-auto mb-3" />
                    <p className="text-sm font-medium">No interactions logged yet.</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {contactLogs.map(log => {
                      const typeBg: Record<string, string> = {
                        'Meeting': 'bg-green-500', 'Phone Call': 'bg-blue-500', 'Zoom': 'bg-sky-500',
                        'Email': 'bg-orange-500', 'Message': 'bg-purple-500', 'Note': 'bg-amber-700', 'Other': 'bg-slate-500',
                        'Report': 'bg-emerald-600',
                      };
                      const badgeCls = typeBg[log.contact_type] ?? 'bg-slate-500';
                      const dt = log.logged_at ? new Date(log.logged_at).toLocaleString() : '';
                      return (
                        <div key={log.id} className="border border-[#E5E7EB] rounded-2xl p-4">
                          <div className="flex items-center justify-between mb-2">
                            <span className={cn("text-xs font-bold px-2.5 py-1 rounded-full text-white", badgeCls)}>
                              {log.contact_type}
                            </span>
                            <div className="flex items-center gap-2">
                              <span className="text-xs text-[#9CA3AF]">{dt}</span>
                              <button
                                type="button"
                                onClick={() => handleDeleteLog(log.id)}
                                className="text-[#9CA3AF] hover:text-rose-500 transition-colors"
                                title="Delete interaction"
                              >
                                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                                  <polyline points="3 6 5 6 21 6" />
                                  <path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6" />
                                  <path d="M10 11v6M14 11v6" />
                                  <path d="M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2" />
                                </svg>
                              </button>
                            </div>
                          </div>
                          {log.notes && (() => {
                            const isExpanded = expandedLogIds.has(log.id);
                            const toggle = () => setExpandedLogIds(prev => {
                              const next = new Set(prev);
                              isExpanded ? next.delete(log.id) : next.add(log.id);
                              return next;
                            });
                            const preview = log.notes.slice(0, 120) + (log.notes.length > 120 ? '…' : '');
                            return (
                              <div>
                                <p className="text-sm text-[#4B5563] whitespace-pre-wrap leading-relaxed">
                                  {isExpanded ? log.notes : preview}
                                </p>
                                {log.notes.length > 120 && (
                                  <button
                                    type="button"
                                    onClick={toggle}
                                    className="mt-1 text-xs text-[var(--brand-accent,#4F46E5)] hover:underline font-medium"
                                  >
                                    {isExpanded ? 'Show less' : 'Show more'}
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                          {log.recording_url && (
                            <div className="mt-3 space-y-2">
                              <audio controls src={log.recording_url} className="w-full h-8" />
                              <button
                                type="button"
                                onClick={() => transcribeLogEntry(log)}
                                disabled={transcribingLogId === log.id}
                                className="flex items-center gap-1.5 px-3 py-1.5 bg-[#F3F4F6] hover:bg-[#EEF2FF] text-[#4B5563] hover:text-[var(--brand-accent,#4F46E5)] rounded-lg text-xs font-medium transition-colors disabled:opacity-50"
                              >
                                <Mic size={13} />
                                {transcribingLogId === log.id ? 'Transcribing...' : 'Transcribe to notes'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Edit Contact Modal */}
      <AnimatePresence>
        {isEditModalOpen && editingContact && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsEditModalOpen(false)}
              className="fixed inset-0 bg-black/50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-2xl bg-white rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="sticky top-0 bg-white border-b border-[#E5E7EB] px-6 py-4 flex items-center justify-between">
                <h2 className="text-xl font-bold text-[#1F2937]">Edit Contact</h2>
                <button
                  type="button"
                  onClick={() => setIsEditModalOpen(false)}
                  className="p-1 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280]"
                >
                  <X size={24} />
                </button>
              </div>

              <div className="p-6 space-y-6">
                {/* Full Name */}
                <div>
                  <label htmlFor="edit-fullname" className="block text-sm font-semibold text-[#1F2937] mb-2">Full Name</label>
                  <input
                    id="edit-fullname"
                    type="text"
                    placeholder="Full name"
                    value={editingContact.fullName}
                    onChange={e => setEditingContact({ ...editingContact, fullName: e.target.value })}
                    className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                  />
                </div>

                {/* Nickname */}
                <div>
                  <label htmlFor="edit-nickname" className="block text-sm font-semibold text-[#1F2937] mb-2">Nickname</label>
                  <input
                    id="edit-nickname"
                    type="text"
                    placeholder="Nickname"
                    value={editingContact.nickname || ''}
                    onChange={e => setEditingContact({ ...editingContact, nickname: e.target.value })}
                    className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                  />
                </div>

                {/* Emails */}
                <div>
                  <label className="block text-sm font-semibold text-[#1F2937] mb-2">Emails</label>
                  <div className="space-y-2">
                    {editingContact.emails.map((email, i) => (
                      <div key={i} className="flex gap-2">
                        <input
                          type="email"
                          placeholder="Email address"
                          value={email.value}
                          onChange={e => {
                            const newEmails = [...editingContact.emails];
                            newEmails[i] = { ...newEmails[i], value: e.target.value };
                            setEditingContact({ ...editingContact, emails: newEmails });
                          }}
                          className="flex-1 px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingContact({
                            ...editingContact,
                            emails: editingContact.emails.filter((_, idx) => idx !== i)
                          })}
                          className="p-2 hover:bg-red-50 hover:text-red-600 rounded-lg text-[#6B7280]"
                          title="Delete email"
                          aria-label="Delete email"
                        >
                          <X size={20} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEditingContact({ ...editingContact, emails: [...editingContact.emails, { label: 'work', value: '' }] })}
                      className="text-sm text-[var(--brand-accent,#4F46E5)] hover:underline font-medium"
                    >
                      + Add Email
                    </button>
                  </div>
                </div>

                {/* Phones */}
                <div>
                  <label className="block text-sm font-semibold text-[#1F2937] mb-2">Phones</label>
                  <div className="space-y-2">
                    {editingContact.phones.map((phone, i) => (
                      <div key={i} className="flex gap-2">
                        <input
                          type="tel"
                          placeholder="Phone number"
                          value={phone.value}
                          onChange={e => {
                            const newPhones = [...editingContact.phones];
                            newPhones[i] = { ...newPhones[i], value: e.target.value };
                            setEditingContact({ ...editingContact, phones: newPhones });
                          }}
                          className="flex-1 px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                        />
                        <button
                          type="button"
                          onClick={() => setEditingContact({
                            ...editingContact,
                            phones: editingContact.phones.filter((_, idx) => idx !== i)
                          })}
                          className="p-2 hover:bg-red-50 hover:text-red-600 rounded-lg text-[#6B7280]"
                          title="Delete phone"
                          aria-label="Delete phone"
                        >
                          <X size={20} />
                        </button>
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setEditingContact({ ...editingContact, phones: [...editingContact.phones, { label: 'mobile', value: '' }] })}
                      className="text-sm text-[var(--brand-accent,#4F46E5)] hover:underline font-medium"
                    >
                      + Add Phone
                    </button>
                  </div>
                </div>

                {/* Organization */}
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="edit-org" className="block text-sm font-semibold text-[#1F2937] mb-2">Organization</label>
                    <input
                      id="edit-org"
                      type="text"
                      placeholder="Organization"
                      value={editingContact.organization.name || ''}
                      onChange={e => setEditingContact({
                        ...editingContact,
                        organization: { ...editingContact.organization, name: e.target.value }
                      })}
                      className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                    />
                  </div>
                  <div>
                    <label htmlFor="edit-title" className="block text-sm font-semibold text-[#1F2937] mb-2">Title</label>
                    <input
                      id="edit-title"
                      type="text"
                      placeholder="Job title"
                      value={editingContact.organization.title || ''}
                      onChange={e => setEditingContact({
                        ...editingContact,
                        organization: { ...editingContact.organization, title: e.target.value }
                      })}
                      className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                    />
                  </div>
                </div>

                {/* Birthday */}
                <div>
                  <label htmlFor="edit-birthday" className="block text-sm font-semibold text-[#1F2937] mb-2">Birthday</label>
                  <input
                    id="edit-birthday"
                    type="date"
                    value={editingContact.birthday || ''}
                    onChange={e => setEditingContact({ ...editingContact, birthday: e.target.value })}
                    className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                  />
                </div>

                {/* Labels */}
                <div>
                  <label htmlFor="edit-label-input" className="block text-sm font-semibold text-[#1F2937] mb-2">Labels</label>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {editingContact.labels.length === 0 ? (
                      <span className="text-xs text-[#9CA3AF]">No labels on this contact</span>
                    ) : (
                      editingContact.labels.map(label => (
                        <span
                          key={label}
                          className="inline-flex items-center gap-1.5 pl-3 pr-1.5 py-1 bg-[#F3F4F6] text-[#4B5563] text-xs font-semibold rounded-full"
                        >
                          <span>{label}</span>
                          <button
                            type="button"
                            aria-label={`Remove label ${label}`}
                            onClick={() => setEditingContact({
                              ...editingContact,
                              labels: editingContact.labels.filter(l => l !== label),
                            })}
                            className="p-0.5 rounded-full text-[#6B7280] hover:bg-red-100 hover:text-red-600 transition-colors"
                          >
                            <X size={12} />
                          </button>
                        </span>
                      ))
                    )}
                  </div>
                  <div className="flex gap-2 mb-2">
                    <input
                      id="edit-label-input"
                      type="text"
                      value={editLabelInput}
                      onChange={e => setEditLabelInput(e.target.value)}
                      onKeyDown={e => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          const cleaned = cleanContactLabel(editLabelInput);
                          if (!cleaned) return;
                          if (!editingContact.labels.some(l => l.toLowerCase() === cleaned.toLowerCase())) {
                            setEditingContact({ ...editingContact, labels: [...editingContact.labels, cleaned] });
                          }
                          setEditLabelInput('');
                        }
                      }}
                      placeholder="Add label..."
                      className="flex-1 px-4 py-2 border border-[#D1D5DB] rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                    />
                    <button
                      type="button"
                      disabled={!cleanContactLabel(editLabelInput)}
                      onClick={() => {
                        const cleaned = cleanContactLabel(editLabelInput);
                        if (!cleaned) return;
                        if (!editingContact.labels.some(l => l.toLowerCase() === cleaned.toLowerCase())) {
                          setEditingContact({ ...editingContact, labels: [...editingContact.labels, cleaned] });
                        }
                        setEditLabelInput('');
                      }}
                      className="px-4 py-2 bg-[#F3F4F6] hover:bg-[#EEF2FF] hover:text-[var(--brand-accent,#4F46E5)] text-[#374151] text-sm font-semibold rounded-lg disabled:opacity-50 transition-colors"
                    >
                      Add
                    </button>
                  </div>
                  {(() => {
                    const existingLow = new Set(editingContact.labels.map(l => l.toLowerCase()));
                    const filter = editLabelInput.trim().toLowerCase();
                    const available = allLabels.filter(
                      l => !existingLow.has(l.toLowerCase()) && (!filter || l.toLowerCase().includes(filter)),
                    );
                    if (available.length === 0) return null;
                    return (
                      <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                        {available.map(label => (
                          <button
                            key={label}
                            type="button"
                            onClick={() => {
                              setEditingContact({ ...editingContact, labels: [...editingContact.labels, label] });
                              setEditLabelInput('');
                            }}
                            className="px-2.5 py-1 bg-[#F9FAFB] border border-[#E5E7EB] hover:border-[var(--brand-accent,#4F46E5)] hover:text-[var(--brand-accent,#4F46E5)] text-[#4B5563] text-xs font-medium rounded-full transition-colors"
                          >
                            + {label}
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                {/* Notes */}
                <div>
                  <label htmlFor="edit-notes" className="block text-sm font-semibold text-[#1F2937] mb-2">Notes</label>
                  <textarea
                    id="edit-notes"
                    placeholder="Add notes about this contact"
                    value={editingContact.notes || ''}
                    onChange={e => setEditingContact({ ...editingContact, notes: e.target.value })}
                    rows={4}
                    className="w-full px-4 py-2 border border-[#D1D5DB] rounded-lg focus:outline-none focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)]"
                  />
                </div>

                {/* Buttons */}
                <div className="flex justify-end gap-3 pt-4 border-t">
                  <button
                    type="button"
                    onClick={() => setIsEditModalOpen(false)}
                    className="px-4 py-2 border border-[#D1D5DB] rounded-lg text-[#4B5563] font-medium hover:bg-[#F3F4F6] transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveContact}
                    className="px-4 py-2 bg-[var(--brand-accent,#4F46E5)] text-white rounded-lg font-medium hover:bg-[var(--brand-accent-dark,#4338CA)] transition-colors"
                  >
                    Save Changes
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {endreDeltakerContact && (
        <EndreDeltakerModal contact={endreDeltakerContact} onClose={() => setEndreDeltakerContact(null)} />
      )}

      {pendingReports && (
        <PendingReportsModal
          contacts={contacts}
          logTableId={logTableId}
          initialEmails={pendingReports.emails}
          onClose={() => setPendingReports(null)}
          onSent={contactId => {
            setAnalyticsLoaded(false);
            if (contactId && contactId === selectedContactId && logTableId) {
              getContactLogs(logTableId, contactId)
                .then(logs => setLastReportLog(logs.find(l => l.contact_type === 'Report') ?? null))
                .catch(() => {});
            }
          }}
        />
      )}

      {registerContact && (
        <RegisterUserModal contact={registerContact} onClose={() => setRegisterContact(null)} />
      )}

      {/* Send report preview + confirmation */}
      {reportSend && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
          <div className="fixed inset-0 bg-black/50" onClick={() => !reportSend.sending && setReportSend(null)} />
          <div className="relative bg-white rounded-3xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto">
            <h3 className="text-lg font-bold text-[#111827]">Send rapport — {reportSend.contact.fullName}</h3>
            <p className="text-xs text-[#6B7280] mb-4">Skrives til Enkel endring CMS og til kundens kontaktlogg (synlig for alle CMS-brukere).</p>
            {reportSend.loading && <p className="text-sm text-[#6B7280]">Henter samtale fra CMS…</p>}
            {reportSend.report && (
              <dl className="text-sm space-y-2 mb-4">
                <div><dt className="text-xs text-[#6B7280]">Møtedato (Reminder sent)</dt><dd>{reportSend.report.dato}</dd></div>
                <div><dt className="text-xs text-[#6B7280]">CMS-samtale</dt><dd>{reportSend.samtaler.length === 1
                  ? `#${reportSend.samtaler[0].id} · ${reportSend.samtaler[0].dato}${reportSend.samtaler[0].tidspunkt ? ' ' + reportSend.samtaler[0].tidspunkt : ''} · nå: ${reportSend.samtaler[0].status}${reportSend.samtaler[0].utfall ? ' / ' + reportSend.samtaler[0].utfall : ''}`
                  : '—'}</dd></div>
                <div><dt className="text-xs text-[#6B7280]">Status / utfall</dt><dd>{reportSend.report.status}{reportSend.report.utfall ? ` / ${reportSend.report.utfall}` : ''}</dd></div>
                <div><dt className="text-xs text-[#6B7280]">Notater (ordrett fra Critical note)</dt><dd className="whitespace-pre-wrap rounded-xl bg-[#F9FAFB] border border-[#E5E7EB] p-3">{reportSend.report.notater}</dd></div>
              </dl>
            )}
            {reportSend.samtaler.length === 1 && !reportSend.done && (
              <div className="mb-4">
                <ReportExtrasFields
                  samtale={reportSend.samtaler[0]}
                  value={reportSend.extras}
                  onChange={patch => setReportSend(prev => prev && { ...prev, extras: { ...prev.extras, ...patch }, error: null })}
                  disabled={reportSend.sending}
                />
              </div>
            )}
            {reportSend.samtaler.length === 1 && ['Gjennomført', 'Avlyst', 'Ikke møtt'].includes(reportSend.samtaler[0].status) && !reportSend.done && (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-xl p-3 mb-4">
                Denne samtalen er allerede rapportert ({reportSend.samtaler[0].status}). Sending overskriver både samtalen og notatet i kontaktloggen.
              </p>
            )}
            {reportSend.done && (
              <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4">
                Rapport sendt og lagret i CMS (samtale #{reportSend.done.coachingId}).
              </p>
            )}
            {reportSend.error && (
              <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3 mb-4">{reportSend.error}</p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportSend(null)}
                disabled={reportSend.sending}
                className="px-4 py-2 rounded-xl border border-[#E5E7EB] text-sm font-medium text-[#374151] hover:bg-[#F9FAFB] disabled:opacity-50"
              >
                {reportSend.done ? 'Lukk' : 'Avbryt'}
              </button>
              {!reportSend.done && (
                <button
                  type="button"
                  onClick={confirmReportSend}
                  disabled={reportSend.loading || reportSend.sending || !reportSend.report || reportSend.samtaler.length !== 1 || Boolean(validateExtras(reportSend.samtaler[0], reportSend.extras))}
                  className="px-4 py-2 rounded-xl bg-[#059669] hover:bg-[#047857] text-white text-sm font-medium disabled:opacity-50"
                >
                  {reportSend.sending ? 'Sender…' : 'Bekreft og send'}
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Google Calendar Sync Modal */}
      {isCalSyncOpen && logTableId && (
        <CalendarSyncModal
          logTableId={logTableId}
          contacts={contacts}
          userEmail={authUser?.email || null}
          onClose={() => setIsCalSyncOpen(false)}
        />
      )}

      {/* iCal Import Modal */}
      <AnimatePresence>
        {isICalImportOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsICalImportOpen(false)}
              className="fixed inset-0 bg-black/50"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="relative w-full max-w-2xl bg-white rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="sticky top-0 bg-white border-b border-[#E5E7EB] px-6 py-4 flex items-center justify-between">
                <h2 className="text-xl font-bold text-[#1F2937]">Import Calendar Events</h2>
                <button
                  type="button"
                  onClick={() => setIsICalImportOpen(false)}
                  className="p-1 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280]"
                  title="Close"
                  aria-label="Close modal"
                >
                  <X size={24} />
                </button>
              </div>

              <div className="p-6 space-y-4">
                {!icalEvents.length ? (
                  <div className="space-y-4">
                    <p className="text-sm text-[#6B7280]">
                      Upload a calendar file (.ics) to import meetings and create contact logs
                    </p>
                    <label className="block">
                      <div className="border-2 border-dashed border-[#D1D5DB] rounded-lg p-6 text-center cursor-pointer hover:border-[var(--brand-accent,#4F46E5)] hover:bg-[#F3F4F6] transition-colors">
                        <Upload size={32} className="mx-auto mb-2 text-[#9CA3AF]" />
                        <p className="text-sm font-medium text-[#4B5563]">Choose .ics file</p>
                        <input
                          type="file"
                          accept=".ics,.ical,.ifb,. ifbt"
                          onChange={async (e) => {
                            const file = e.currentTarget.files?.[0];
                            if (file) await handleICalFileUpload(file);
                          }}
                          className="hidden"
                        />
                      </div>
                    </label>
                    {icalError && (
                      <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                        {icalError}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="p-3 bg-blue-50 border border-blue-200 rounded-lg text-sm text-blue-700">
                      Found {icalEvents.length} events. Select which ones to import:
                    </div>

                    <div className="max-h-96 overflow-y-auto space-y-2">
                      {icalEvents.map((event, i) => {
                        const matchingContactIds = getMatchingContactIds(event, contacts);
                        const matchingContacts = matchingContactIds
                          .map(id => contacts.find(c => c.id === id))
                          .filter(Boolean);
                        const eventLabels = extractLabelsFromEventName(
                          event.summary,
                          Array.from(new Set(contacts.flatMap(c => c.labels)))
                        );
                        const hasParticipants = matchingContacts.length > 0;

                        return (
                          <label
                            key={i}
                            className={cn(
                              'flex gap-3 p-3 border rounded-lg cursor-pointer transition-colors',
                              hasParticipants
                                ? 'border-[#E5E7EB] hover:bg-[#F9FAFB]'
                                : 'border-[#FEE2E2] bg-red-50/50 opacity-50 cursor-not-allowed'
                            )}
                          >
                            <input
                              type="checkbox"
                              checked={selectedEventsToImport.has(i.toString())}
                              onChange={(e) => {
                                if (!hasParticipants) return;
                                const newSelected = new Set(selectedEventsToImport);
                                if (e.target.checked) {
                                  newSelected.add(i.toString());
                                } else {
                                  newSelected.delete(i.toString());
                                }
                                setSelectedEventsToImport(newSelected);
                              }}
                              disabled={!hasParticipants}
                              className="mt-1"
                            />
                            <div className="flex-1 min-w-0">
                              <p className="font-medium text-[#1F2937] text-sm">{event.summary}</p>
                              <p className="text-xs text-[#6B7280]">
                                {event.dateStart.toLocaleDateString()} {event.dateStart.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                              </p>
                              {hasParticipants ? (
                                <div className="mt-2 space-y-1">
                                  <p className="text-xs text-[var(--brand-accent,#4F46E5)]">
                                    📍 {matchingContacts.map(c => c?.fullName).filter(Boolean).join(', ')}
                                  </p>
                                  {eventLabels.length > 0 && (
                                    <div className="flex gap-1 flex-wrap">
                                      {eventLabels.map(label => (
                                        <span key={label} className="text-xs bg-[#4F46E5]/10 text-[var(--brand-accent,#4F46E5)] px-2 py-0.5 rounded">
                                          + {label}
                                        </span>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <p className="text-xs text-red-600 mt-2">No matching participants</p>
                              )}
                            </div>
                          </label>
                        );
                      })}
                    </div>

                    {icalLoading && icalImportProgress.total > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between text-sm">
                          <span className="text-[#6B7280]">
                            Importing {icalImportProgress.current} of {icalImportProgress.total} events...
                          </span>
                          <span className="text-[var(--brand-accent,#4F46E5)] font-medium">
                            {Math.round((icalImportProgress.current / icalImportProgress.total) * 100)}%
                          </span>
                        </div>
                        <div className="w-full bg-[#E5E7EB] rounded-full h-2">
                          <div
                            className="bg-[var(--brand-accent,#4F46E5)] h-2 rounded-full transition-all"
                            style={{ width: `${(icalImportProgress.current / icalImportProgress.total) * 100}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <div className="flex justify-end gap-3 pt-4 border-t">
                      <button
                        type="button"
                        onClick={() => {
                          if (icalLoading) {
                            setICalImportCancelled(true);
                          } else {
                            setIsICalImportOpen(false);
                            setICalEvents([]);
                            setSelectedEventsToImport(new Set());
                            setICalImportProgress({ current: 0, total: 0 });
                          }
                        }}
                        className="px-4 py-2 border border-[#D1D5DB] rounded-lg text-[#4B5563] font-medium hover:bg-[#F3F4F6] transition-colors"
                      >
                        {icalLoading ? 'Cancel Import' : 'Cancel'}
                      </button>
                      <button
                        type="button"
                        onClick={handleImportSelectedEvents}
                        disabled={icalLoading || selectedEventsToImport.size === 0}
                        className="px-4 py-2 bg-[var(--brand-accent,#4F46E5)] text-white rounded-lg font-medium hover:bg-[var(--brand-accent-dark,#4338CA)] disabled:opacity-50 transition-colors"
                      >
                        {icalLoading ? 'Importing...' : `Import ${selectedEventsToImport.size} Events`}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Import Modal */}
      <AnimatePresence>
        {isImportModalOpen && (
          <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setIsImportModalOpen(false)}
              className="absolute inset-0 bg-black/40 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 20 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 20 }}
              className="relative w-full max-w-2xl bg-white rounded-3xl shadow-2xl overflow-hidden max-sm:rounded-b-none max-sm:max-h-[92dvh] max-sm:overflow-y-auto"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-2xl font-bold tracking-tight">Import Contacts</h2>
                  <button type="button" aria-label="Close" onClick={() => setIsImportModalOpen(false)} className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]">
                    <X size={20} />
                  </button>
                </div>
                <p className="text-sm text-[#6B7280] mb-6">
                  Paste the content of a Google Contacts or Kajabi contacts CSV export below.
                </p>
                <textarea
                  value={importText}
                  onChange={(e) => setImportText(e.target.value)}
                  placeholder="First Name,Middle Name,Last Name,..."
                  className="w-full h-64 p-4 bg-[#F9FAFB] border border-[#E5E7EB] rounded-2xl text-xs font-mono focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none resize-none mb-6"
                />
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => setIsImportModalOpen(false)}
                    className="flex-1 py-3 px-4 bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] rounded-xl font-medium transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleImport}
                    disabled={!importText.trim() || importing}
                    className="flex-1 py-3 px-4 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-xl font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {importing ? 'Importing...' : 'Parse & Import'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Floating Action Button */}
      <button
        type="button"
        onClick={() => setIsAddContactOpen(true)}
        className="fixed bottom-6 right-6 w-14 h-14 rounded-full bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white shadow-lg flex items-center justify-center transition-all hover:scale-110 z-40"
        title="Add new contact"
        aria-label="Add new contact"
      >
        <Plus size={24} />
      </button>

      {/* Add Contact Modal */}
      <AnimatePresence>
        {isAddContactOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.95 }}
              className="bg-white rounded-2xl shadow-xl max-w-md w-full mx-4"
            >
              <div className="p-8">
                <div className="flex items-center justify-between mb-6">
                  <h2 className="text-2xl font-bold tracking-tight">Add Contact</h2>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setIsAddContactOpen(false)}
                    className="p-2 hover:bg-[#F3F4F6] rounded-full text-[#6B7280]"
                  >
                    <X size={20} />
                  </button>
                </div>

                <div className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-[#374151] mb-1">
                      Full Name *
                    </label>
                    <input
                      type="text"
                      value={addContactForm.fullName}
                      onChange={(e) => setAddContactForm(prev => ({ ...prev, fullName: e.target.value }))}
                      placeholder="John Doe"
                      className="w-full px-4 py-2 border border-[#E5E7EB] rounded-xl focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-[#374151] mb-1">
                      Email *
                    </label>
                    <input
                      type="email"
                      value={addContactForm.email}
                      onChange={(e) => setAddContactForm(prev => ({ ...prev, email: e.target.value }))}
                      placeholder="john@example.com"
                      className="w-full px-4 py-2 border border-[#E5E7EB] rounded-xl focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-sm font-medium text-[#374151] mb-1">
                      Phone (optional)
                    </label>
                    <input
                      type="tel"
                      value={addContactForm.phone}
                      onChange={(e) => setAddContactForm(prev => ({ ...prev, phone: e.target.value }))}
                      placeholder="+47 123 45 678"
                      className="w-full px-4 py-2 border border-[#E5E7EB] rounded-xl focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none"
                    />
                  </div>

                  {error && (
                    <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
                      {error}
                    </div>
                  )}
                </div>

                <div className="flex gap-3 mt-6">
                  <button
                    type="button"
                    onClick={() => setIsAddContactOpen(false)}
                    className="flex-1 py-3 px-4 bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#4B5563] rounded-xl font-medium transition-all"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddContact}
                    disabled={addContactLoading}
                    className="flex-1 py-3 px-4 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-xl font-medium transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {addContactLoading ? 'Adding...' : 'Add Contact'}
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

      {/* Rename / Delete Label Modal */}
      <AnimatePresence>
        {labelModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => !labelActionLoading && setLabelModal(null)}
              className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.95, y: 10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: 10 }}
              className="relative bg-white w-full max-w-md rounded-2xl shadow-2xl border border-[#E5E7EB] p-6"
            >
              {(() => {
                const count = labelCounts.get(labelModal.label) || 0;
                if (labelModal.mode === 'rename') {
                  const cleanedTarget = cleanContactLabel(renameLabelInput);
                  const mergeTarget = cleanedTarget && cleanedTarget.toLowerCase() !== labelModal.label.toLowerCase()
                    ? allLabels.find(l => l.toLowerCase() === cleanedTarget.toLowerCase())
                    : null;
                  return (
                    <>
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-lg font-bold text-[#1F2937]">Rename Label</h3>
                        <button
                          type="button"
                          disabled={labelActionLoading}
                          onClick={() => setLabelModal(null)}
                          className="p-1.5 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280]"
                        >
                          <X size={20} />
                        </button>
                      </div>
                      <p className="text-sm text-[#4B5563] mb-4">
                        Rename <span className="font-semibold text-[#111827]">"{labelModal.label}"</span> across{' '}
                        <span className="font-semibold">{count}</span> contact{count === 1 ? '' : 's'}.
                      </p>
                      <input
                        type="text"
                        value={renameLabelInput}
                        onChange={e => setRenameLabelInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' && !labelActionLoading && cleanedTarget) {
                            e.preventDefault();
                            handleRenameLabel();
                          }
                        }}
                        placeholder="New label name..."
                        className="w-full px-4 py-2.5 border border-[#D1D5DB] rounded-xl text-sm focus:ring-2 focus:ring-[var(--brand-accent,#4F46E5)] outline-none mb-3"
                        autoFocus
                      />
                      {mergeTarget && (
                        <div className="mb-4 p-3 bg-amber-50 border border-amber-200 rounded-lg text-xs text-amber-800">
                          Label <span className="font-semibold">"{mergeTarget}"</span> already exists. Renaming will merge both labels without duplicates.
                        </div>
                      )}
                      <div className="flex justify-end gap-3 mt-4">
                        <button
                          type="button"
                          disabled={labelActionLoading}
                          onClick={() => setLabelModal(null)}
                          className="px-4 py-2 border border-[#D1D5DB] rounded-lg text-sm font-medium text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={labelActionLoading || !cleanedTarget || cleanedTarget === labelModal.label}
                          onClick={handleRenameLabel}
                          className="px-4 py-2 bg-[var(--brand-accent,#4F46E5)] hover:bg-[var(--brand-accent-dark,#4338CA)] text-white rounded-lg text-sm font-medium disabled:opacity-50"
                        >
                          {labelActionLoading ? 'Saving...' : mergeTarget ? 'Merge Labels' : 'Rename'}
                        </button>
                      </div>
                    </>
                  );
                }

                return (
                  <>
                    <div className="flex items-center justify-between mb-4">
                      <h3 className="text-lg font-bold text-[#1F2937]">Delete Label</h3>
                      <button
                        type="button"
                        disabled={labelActionLoading}
                        onClick={() => setLabelModal(null)}
                        className="p-1.5 hover:bg-[#F3F4F6] rounded-lg text-[#6B7280]"
                      >
                        <X size={20} />
                      </button>
                    </div>
                    <p className="text-sm text-[#4B5563] mb-2">
                      Remove label <span className="font-semibold text-[#111827]">"{labelModal.label}"</span> from{' '}
                      <span className="font-semibold">{count}</span> contact{count === 1 ? '' : 's'}?
                    </p>
                    <p className="text-xs text-[#6B7280] mb-5">
                      No contacts will be deleted — only the label will be removed.
                    </p>
                    <div className="flex justify-end gap-3">
                      <button
                        type="button"
                        disabled={labelActionLoading}
                        onClick={() => setLabelModal(null)}
                        className="px-4 py-2 border border-[#D1D5DB] rounded-lg text-sm font-medium text-[#4B5563] hover:bg-[#F3F4F6] disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={labelActionLoading}
                        onClick={handleDeleteLabel}
                        className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg text-sm font-medium disabled:opacity-50"
                      >
                        {labelActionLoading ? 'Removing...' : 'Delete Label'}
                      </button>
                    </div>
                  </>
                );
              })()}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default function App() {
  return (
    <AuthGate>
      <ContactsApp />
    </AuthGate>
  );
}
