import { useState, useMemo, useEffect, useCallback, useContext, useRef, lazy, Suspense } from 'react';
import { t as tr } from '../i18n';
import { istTodayYmd, useIstToday } from '../utils/istClock';
import { useNavigate } from 'react-router-dom';
import { QRCodeCanvas } from 'qrcode.react';
import apiClient from '../api/apiClient';
import { AuthContext } from '../auth/AuthContext';
import useOffline from '../hooks/useOffline';
import { getThermalConfig } from '../utils/thermalPrinter';
import { printThermalToken } from '../utils/thermalPrint';
import { isPatientArrived } from '../utils/arrival';
import AppointmentCard from '../components/AppointmentCard';
import '../styles/global.css';
import '../styles/AppointmentBoard.css';
import '../styles/MobileAndroidBooking.css';
// Lazy — pulls in react-pdf/qrcode, which don't need to be part of the
// board's own bundle.
const ReportPreviewModal = lazy(() => import('../components/ReportPreviewModal'));
import useTickClock from '../utils/useTickClock';
import { formatElapsed, premisesSeverity, premisesPillStyle } from '../utils/timeTracking';
import { useOverdue } from '../components/OverdueAppointments/OverdueContext';
import { getTrackingUrl } from '../utils/trackingUrl';
import { buildPatientAge, formatPatientAge, parsePatientAge } from '../utils/patientAge';
import { formatToken } from '../utils/tokenFormat';
import { addAppointmentComment } from '../api/appointments/appointmentServiceApi';
import ChangeHistory from '../components/saral/ChangeHistory';
import { getServiceLines, getUniqueModalities, matchesAnyModality, getReportProgressLabel, getStageElapsedMinutes, formatStageElapsed, getStageSlaBucket } from '../utils/appointmentServices';
import useLiveAppointments from '../hooks/useLiveAppointments';
import { watchPatients, findDuplicateCandidates } from '../db/repos/patientsRepo';
import { fetchApprovalMap, approvalForAppointment, approvalBadge } from '../utils/approvalLookup';
import { withDoctorPrefix } from '../utils/referrerFormat';
import { celebrate } from '../utils/celebrate';
import PatientSourceSelect from '../components/PatientSourceSelect';
import NewVisitSheet from '../components/frontdesk/NewVisitSheet';
import FrontDesk from '../components/frontdesk/FrontDesk';
import BookingsToCheck from '../components/frontdesk/BookingsToCheck';
import { snapshotPersonnel, watchPersonnel } from '../db/repos/personnelRepo';
import { snapshotServiceCharges, watchServiceCharges } from '../db/repos/serviceChargesRepo';
import { rankPatientDuplicates, rankReferrerDuplicates } from '../utils/duplicateMatch';
import { syncNow } from '../sync/SyncEngine';

// --- CONSTANTS ---

const MODALITIES = ['ULTRASOUND', 'X-RAY', 'CT', 'MRI', 'DEXA', 'ANGIOGRAPHY', 'MAMMOGRAPHY', 'PET-CT', 'NUCLEAR MEDICINE', 'FLUOROSCOPY'];
// Today in India (not the browser's zone). TODAY / YESTERDAY themselves live in
// the component (useIstToday) so a board left open overnight rolls to the new day.
const getTodayString = () => istTodayYmd();
// Pure YYYY-MM-DD arithmetic (no clock), used to window the paid-invoice lookup.
const shiftIsoDate = (isoDate, days) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

// --- CONSTANTS ---

const INFORMATION_SOURCES = [
  'By Doctor',
  'Social Media',
  'Word of Mouth',
  'Newspaper / Ad',
  'Camp / Outreach',
  'Hospital Website',
  'Community Outreach',
  'Other'
];

// The search box also finds a visit by its token ("A-02", "a02", "2") or its visit
// number ("APP-166"), since that is what the patient holds in their hand.
const tokenMatches = (app, q) => {
  if (!q) return false;
  const squash = (v) => String(v || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const want = squash(q);
  if (!want) return false;
  const tok = app.tokenNo ?? app.dailyTokenNumber;
  if (tok != null && (squash(formatToken(tok)) === want || String(tok) === want)) return true;
  return squash(app.id).includes(want) && /\d/.test(want) && want.length >= 3;
};

// Why a visit is cancelled: one tap for the common reasons, or a typed one.
const CANCEL_REASONS = ['left', 'later', 'mistake', 'machine', 'cost'];

const STATUS_META = {
  future:      { get label() { return tr('stage.future'); }, color: '#6366f1', bg: '#eef2ff', glow: 'rgba(99,102,241,0.1)', icon: '🕒' },
  scheduled:   { get label() { return tr('stage.notArrived'); }, color: '#475569', bg: '#f1f5f9', glow: 'rgba(71,85,105,0.1)', icon: '⏳' },
  booked:      { get label() { return tr('stage.notArrived'); }, color: '#475569', bg: '#f1f5f9', glow: 'rgba(71,85,105,0.1)', icon: '⏳' },
  confirmed:   { get label() { return tr('stage.arrived'); }, color: '#059669', bg: '#ecfdf5', glow: 'rgba(5,150,105,0.15)', icon: '✅' },
  in_progress: { get label() { return tr('stage.inScan'); }, color: '#d97706', bg: '#fffbe6', glow: 'rgba(217,119,6,0.15)', icon: '⚙️' },
  completed:   { get label() { return tr('stage.waitingReport'); }, color: '#2563eb', bg: '#eff6ff', glow: 'rgba(37,99,235,0.15)', icon: '✅' },
  scanned:     { get label() { return tr('stage.waitingReport'); }, color: '#2563eb', bg: '#eff6ff', glow: 'rgba(37,99,235,0.15)', icon: '✅' },
  reporting:   { get label() { return tr('stage.waitingReport'); }, color: '#7c3aed', bg: '#f5f3ff', glow: 'rgba(124,58,237,0.15)', icon: '📝' },
  reported:    { get label() { return tr('stage.reportReady'); }, color: '#10b981', bg: '#ecfdf5', glow: 'rgba(16,185,129,0.15)', icon: '📄' },
  delivered:   { get label() { return tr('stage.given'); }, color: '#0369a1', bg: '#e0f2fe', glow: 'rgba(3,105,161,0.15)', icon: '📬' },
  cancelled:   { get label() { return tr('stage.cancelled'); }, color: '#dc2626', bg: '#fef2f2', glow: 'rgba(220,38,38,0.15)', icon: '❌' },
  unknown:     { label: 'UNKNOWN', color: '#64748b', bg: '#f8fafc', glow: 'rgba(100,116,139,0.1)', icon: '❓' }
};

const MODALITY_ICONS = {
  'X-RAY': 'XR', 
  'MRI': 'MR', 
  'CT': 'CT', 
  'ULTRASOUND': 'US', 
  'DEXA': 'DX',
  'ANGIOGRAPHY': 'AG',
  'MAMMOGRAPHY': 'MG',
  'PET-CT': 'PET',
  'NUCLEAR MEDICINE': 'NM',
  'FLUOROSCOPY': 'FL'
};

// Token-slip helpers (shared by the thermal print + the HTML slip).
// Age spelled out with its unit (yrs / months / days) + sex on one line.
function tokenAgeSex(app) {
  const { value, unit } = parsePatientAge(app?.patientAge);
  const ageLabel = value ? `${value} ${unit === 'M' ? 'months' : unit === 'D' ? 'days' : 'yrs'}` : '';
  const g = String(app?.patientGender || '').trim().toUpperCase();
  const sex = (g === 'M' || g === 'MALE') ? 'Male' : (g === 'F' || g === 'FEMALE') ? 'Female' : (app?.patientGender || '');
  return [ageLabel, sex].filter(Boolean).join(' · ');
}
// Referred-by with a doctor / other-person tag (blank for Self / walk-in).
function tokenReferredBy(app) {
  const name = String(app?.referredBy || '').trim();
  if (!name || name.toLowerCase() === 'self') return '';
  const tag = app?.referrerIsDoctor === false ? 'Other person' : 'Doctor';
  return `${name} (${tag})`;
}

export default function AppointmentBoard() {
  const navigate = useNavigate();
  const { activeCenterId, activeCenter } = useContext(AuthContext);
  const { isOnline, addToOutbox, counts } = useOffline();
  // 60s tick keeps the on-premises pill counting up; isOverdue comes from the
  // shared OverdueProvider so the row pulse mirrors the bell exactly.
  useTickClock();
  const { isOverdue } = useOverdue();
  const { today: TODAY, yesterday: YESTERDAY } = useIstToday();
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const isMobile = windowWidth < 768;
  const isTablet = windowWidth >= 768 && windowWidth < 1024;
  const [mobileSyncing, setMobileSyncing] = useState(false);
  const handleMobileSync = async () => {
    setMobileSyncing(true);
    try {
      // Appointments are read live; only patients still sync via the engine.
      await Promise.all([refreshAppointments(), syncNow(['patients'])]);
    } catch (e) {
      console.error(e);
    } finally {
      setTimeout(() => setMobileSyncing(false), 800);
    }
  };

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // 60-second tick drives the per-service TAT pills on the ledger.
  // Whole-minute precision is plenty — cheaper than a 1-second tick
  // re-rendering every card.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000);
    return () => clearInterval(t);
  }, []);

  // Which worklist rows have their service ledger expanded. Collapsed
  // by default so the worklist scans as a tight one-line-per-visit
  // list; click "View N services" to unfurl the full ledger. A Set is
  // O(1) toggle + cheap to JSON-serialise if we ever want to persist
  // (not doing that today — collapse is the safer default per visit).
  const [expandedLedgers, setExpandedLedgers] = useState(() => new Set());
  const toggleLedger = (apptId) => {
    setExpandedLedgers(prev => {
      const next = new Set(prev);
      if (next.has(apptId)) next.delete(apptId); else next.add(apptId);
      return next;
    });
  };

  const [activeTab, setActiveTab] = useState('TODAY'); // 'TODAY' or 'PAST'
  const [pastDateRange, setPastDateRange] = useState({ 
    start: YESTERDAY, 
    end: YESTERDAY 
  });
  const [archiveFilterMode, setArchiveFilterMode] = useState('YESTERDAY'); // 'ALL', 'YESTERDAY', or 'RANGE'
  // Recent appointments (not the active-tab slice) — drives the historical
  // "most used services per modality" quick-picks in the booking modal.
  // Fetched live, once per centre.
  const [statsAppointments, setStatsAppointments] = useState([]);
  const [patients, setPatients] = useState([]);
  const [doctors, setDoctors] = useState([]);
  const [ownerDetails, setOwnerDetails] = useState(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [drawerSearchQuery, setDrawerSearchQuery] = useState('');
  const [filters, setFilters] = useState({ date: TODAY, status: 'ALL', modality: 'ALL', doctor: 'ALL', notArrived: false });
  // Midnight in India: anything still pointing at the old today / yesterday moves on.
  const prevTodayRef = useRef(TODAY);
  useEffect(() => {
    const prev = prevTodayRef.current;
    if (prev === TODAY) return;
    prevTodayRef.current = TODAY;
    const prevYesterday = shiftIsoDate(prev, -1);
    setFilters(f => (f.date === prev ? { ...f, date: TODAY } : f));
    setPastDateRange(r => (r.start === prevYesterday && r.end === prevYesterday ? { start: YESTERDAY, end: YESTERDAY } : r));
  }, [TODAY, YESTERDAY]);
  const [expandedRow, setExpandedRow] = useState(null);


  const [isBookingOpen, setIsBookingOpen] = useState(false);
  // Set when the booking form was opened by "Book" on a doctor-portal request (see
  // DoctorRequestsPanel) — carried through to the create-appointment payload so the server marks
  // that request SCHEDULED and links it to the new appointment. Cleared on any other booking.
  const [pendingBookingRequestId, setPendingBookingRequestId] = useState(null);
  // New visit sheet (Dec 2026). The old three-step form stays reachable: add ?desk=old to
  // the address, or use the link under "More" in the sheet.
  const [newVisit, setNewVisit] = useState({ open: false, request: null });
  const deskOld = useMemo(() => {
    try { return new URLSearchParams(window.location.search).get('desk') === 'old'; } catch { return false; }
  }, []);
  const [doctorRequestsOpen, setDoctorRequestsOpen] = useState(false);
  const [doctorRequestsPendingCount, setDoctorRequestsPendingCount] = useState(0);
  const [isAddPatientOpen, setIsAddPatientOpen] = useState(false);
  const [isEditingOpen, setIsEditingOpen] = useState(false);
  const [editingAppointment, setEditingAppointment] = useState(null);
  // Guards against a double-submit (double-click / Enter+click) firing two
  // concurrent PUT /appointments/{id} — the second races the first's RowVersion
  // and the server rejects it as an OCC conflict ("modified by someone else").
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  // Shown when a paid/arrived visit is being moved to a future date — the
  // operator picks how the collected money is returned (wallet credit / cash).
  const [futureRefundModal, setFutureRefundModal] = useState(false);
  // Shown when an edit removed/shrank a PAID service and left the bill overpaid —
  // the operator picks how to return the excess (wallet credit / cash refund),
  // then the edit re-submits with that mode. { open, amount }.
  const [overpayRefundModal, setOverpayRefundModal] = useState({ open: false, amount: 0 });
  // "Patient arrived" success popup — shows the freshly-minted token + who/what.
  const [arrivedModal, setArrivedModal] = useState({ open: false, tokenNo: null, patientName: '', services: [] });
  // "Appointment updated" success popup — summarises what the edit changed.
  const [editSuccessModal, setEditSuccessModal] = useState({ open: false, patientName: '', changes: [], services: [] });
  // Snapshot of the appointment as it was when the edit drawer opened — diffed
  // against the saved state to build the "what changed" success summary.
  const editOriginalRef = useRef(null);
  // Admin-approval visibility — latest request per appointment.
  const [approvalMap, setApprovalMap] = useState({ byInvoice: {}, byAppointment: {}, rows: [] });
  useEffect(() => {
    let alive = true;
    fetchApprovalMap().then(m => { if (alive) setApprovalMap(m); });
    return () => { alive = false; };
  }, []);
  // Payment-received visibility — appointment IDs whose invoice is fully PAID, so
  // a card can show a green "paid" tick. Invoices are no longer offline-cached
  // (Billing reads the live API directly), so this fetches straight from the
  // backend instead of subscribing to a local liveQuery — refreshed on mount
  // and after any action likely to have changed an invoice's paid status (see
  // fetchPaidApptIds() call sites below).
  const [paidApptIds, setPaidApptIds] = useState(() => new Set());
  // Scoped to the window the board is showing (an unpaginated invoice call is
  // capped server-side at 200 rows, which would silently drop ticks on a busy
  // day), and paged with a cursor so nothing is truncated. The invoice date
  // filter is on invoice CreatedAt, and a visit can be pre-paid when it is
  // booked, so look back 30 days before the first visible day.
  const paidWindowFirstDay = activeTab === 'TODAY'
    ? filters.date
    : activeTab === 'FUTURE'
      ? TODAY
      : (archiveFilterMode === 'RANGE'
        ? pastDateRange.start
        : archiveFilterMode === 'YESTERDAY'
          ? YESTERDAY
          : shiftIsoDate(TODAY, -60));
  const paidWindowStart = shiftIsoDate(paidWindowFirstDay || TODAY, -30);
  const fetchPaidApptIds = useCallback(async () => {
    try {
      const ids = new Set();
      let cursor = null;
      for (let page = 0; page < 20; page++) {
        const res = await apiClient.get('/finance/invoices', {
          params: { status: 'PAID', startDate: paidWindowStart, pageSize: 500, ...(cursor ? { cursor } : {}) },
          suppressErrorToast: true,
        });
        const items = Array.isArray(res?.data) ? res.data : (res?.data?.items || []);
        for (const i of items) if (i.appointmentId) ids.add(i.appointmentId);
        cursor = Array.isArray(res?.data) ? null : (res?.data?.nextCursor || null);
        if (!cursor) break;
      }
      setPaidApptIds(ids);
    } catch (err) {
      console.warn('[AppointmentBoard] paid-invoice fetch failed', err);
    }
  }, [paidWindowStart]);
  // Load on mount / window change, then keep it fresh (a payment collected in
  // Billing shows up here within ~30s) — paused while the tab is hidden.
  useEffect(() => {
    fetchPaidApptIds();
    const id = setInterval(() => { if (!document.hidden) fetchPaidApptIds(); }, 30_000);
    return () => clearInterval(id);
  }, [fetchPaidApptIds]);
  // Multi-service edit state. The drawer's draft inputs (service /
  // modality / amount / referralCutValue) on editingAppointment model
  // the "in-progress" line; editServices is the list of lines already
  // committed via "Add another service". On save we combine the two
  // and POST as `services` to the v2 update endpoint. Each entry may
  // carry an `id` (existing AppointmentService row — server keeps it in
  // place) or no id (newly added — server inserts).
  const [editServices, setEditServices] = useState([]);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);
  const [previewAppointment, setPreviewAppointment] = useState(null);
  // Multi-service rollout — which AppointmentService.Id the open
  // ReportPreviewModal is currently scoped to. Null = "primary line"
  // / legacy single-service path; the modal falls back to the
  // appointment's scalar Service/Modality for the header & thank-you
  // line in that case.
  const [previewServiceId, setPreviewServiceId] = useState(null);
  const [previewReport, setPreviewReport] = useState({ mode: 'Narrative Editor', text: '', impression: '', isFinalized: false });
  // Worklist row expansion — only ONE row can be expanded at a time so
  // a busy worklist doesn't accordion out of control. Set to the
  // appointmentId of the open row, or null when nothing is expanded.
  // Single-service visits don't render the chevron at all.
  const [expandedRowId, setExpandedRowId] = useState(null);
  const [errorModal, setErrorModal] = useState({ isOpen: false, title: '', message: '' });
  const [cancelConfirmModal, setCancelConfirmModal] = useState({ isOpen: false, appointmentId: null, patientName: '' });
  const [cancelWhy, setCancelWhy] = useState({ key: '', text: '' });
  const cancelWhyText = cancelWhy.key === 'other' ? cancelWhy.text.trim() : cancelWhy.key ? tr(`ab.cx.r.${cancelWhy.key}`) : '';
  // Scenario 04 — cancelling a PAID appointment needs admin sign-off; this modal
  // captures the reason and submits a CANCEL_APPOINTMENT request to Approvals.
  const [cancelApprovalModal, setCancelApprovalModal] = useState({ isOpen: false, appointmentId: null, patientName: '', referredBy: '', reason: '', submitting: false });
  // Service edit that removed a service whose referral commission was already PAID
  // — blocked inline, routed here for admin sign-off. `body` is the exact edit
  // payload replayed on approval; `refundMode` returns any patient overpayment.
  const [editApprovalModal, setEditApprovalModal] = useState({ isOpen: false, appointmentId: null, patientName: '', message: '', body: null, refundMode: 'WALLET', reason: '', submitting: false });

  const submitEditServicesApproval = async () => {
    const m = editApprovalModal;
    if (!m.reason.trim() || !m.appointmentId || !m.body) return;
    setEditApprovalModal(s => ({ ...s, submitting: true }));
    try {
      await apiClient.post('/approvals', {
        type: 'EDIT_SERVICES',
        title: `${m.patientName || 'Patient'} — service change after payment`,
        appointmentId: m.appointmentId,
        // Replay the full edit on approval; carry the chosen overpayment refund mode.
        payload: JSON.stringify({ ...m.body, refundMode: m.refundMode }),
        reason: m.reason.trim(),
      });
      window.dispatchEvent(new Event('1rad_approvals_changed'));   // refresh the nav badge
      setEditApprovalModal({ isOpen: false, appointmentId: null, patientName: '', message: '', body: null, refundMode: 'WALLET', reason: '', submitting: false });
      // The change is now PENDING, not applied — close the edit dialog.
      setIsEditingOpen(false);
      setEditingAppointment(null);
      setEditServices([]);
      setErrorModal({ isOpen: true, title: '✅ Sent for approval', message: 'An admin will review this service change in Admin Approval. The bill stays as-is until then.' });
    } catch (e) {
      setEditApprovalModal(s => ({ ...s, submitting: false }));
      showNotif('error', 'COULD NOT SEND', e.response?.data?.error || e.response?.data?.message || 'Please try again.');
    }
  };

  const submitCancelApproval = async () => {
    const { appointmentId, patientName, reason } = cancelApprovalModal;
    if (!reason.trim() || !appointmentId) return;
    setCancelApprovalModal(m => ({ ...m, submitting: true }));
    try {
      await apiClient.post('/approvals', {
        type: 'CANCEL_APPOINTMENT',
        title: `${patientName || 'Patient'} — cancel paid appointment`,
        appointmentId,
        payload: '{}',
        reason: reason.trim(),
      });
      window.dispatchEvent(new Event('1rad_approvals_changed'));   // update the nav badge immediately
      setCancelApprovalModal({ isOpen: false, appointmentId: null, patientName: '', referredBy: '', reason: '', submitting: false });
      setErrorModal({
        isOpen: true,
        title: '✅ Sent for approval',
        message: 'An admin will review this cancellation in Admin Approval. The appointment stays active until then.'
      });
    } catch (e) {
      setCancelApprovalModal(m => ({ ...m, submitting: false }));
      setErrorModal({
        isOpen: true,
        title: 'Could not send request',
        message: e.response?.data?.error || e.response?.data?.message || 'Please try again.'
      });
    }
  };

  // Scenario 05 — correct the "Referred By". Applies immediately when nothing is
  // paid; once payment exists the backend reports requiresApproval and we switch
  // this modal to its reason-capture phase and submit a CHANGE_REFERRER request.
  const [changeRefModal, setChangeRefModal] = useState({ isOpen: false, appointmentId: null, patientName: '', currentReferrer: '', newName: '', newContact: '', isDoctor: true, supportedByDoctor: '', supportedSpecialty: '', supportedDegree: '', email: '', specialty: '', degree: '', address: '', phase: 'edit', reason: '', submitting: false });
  // The change-referrer modal keeps its OWN roster — the shared `referrers`
  // state is a volatile search buffer that booking interactions clear, so the
  // suggestion list would otherwise come up empty.
  const [changeRefOptions, setChangeRefOptions] = useState([]);

  const openChangeRef = (app) => {
    setChangeRefModal({ isOpen: true, appointmentId: app.appointmentId || app.id, patientName: app.patientName || '', currentReferrer: app.referredBy || '', newName: '', newContact: '', isDoctor: true, supportedByDoctor: '', supportedSpecialty: '', supportedDegree: '', email: '', specialty: '', degree: '', address: '', phase: 'edit', reason: '', submitting: false });
    apiClient.get('/referrers', { params: { search: '' } })
      .then(res => setChangeRefOptions(Array.isArray(res.data) ? res.data : []))
      .catch(() => setChangeRefOptions([]));
  };

  const submitChangeReferrer = async () => {
    const m = changeRefModal;
    if (!m.newName.trim() || !m.appointmentId) return;
    setChangeRefModal(s => ({ ...s, submitting: true }));
    try {
      const isSelfRef = m.newName.trim().toLowerCase() === 'self';
      const isOther = m.isDoctor === false && !isSelfRef;
      const res = await apiClient.post(`/appointments/${m.appointmentId}/change-referrer`, {
        newReferrerName: withDoctorPrefix(m.newName, m.isDoctor),
        newReferrerContact: m.newContact.trim() || null,
        newReferrerIsDoctor: m.isDoctor,
        newReferrerSupportedByDoctor: isOther ? (m.supportedByDoctor || '').trim() : null,
        newReferrerEmail: isSelfRef ? null : (m.email || '').trim() || null,
        newReferrerSpecialty: (!isSelfRef && m.isDoctor) ? (m.specialty || '').trim() || null : null,
        newReferrerDegree: (!isSelfRef && m.isDoctor) ? (m.degree || '').trim() || null : null,
        newReferrerAddress: isSelfRef ? null : (m.address || '').trim() || null,
        newReferrerSupportedSpecialty: isOther ? (m.supportedSpecialty || '').trim() || null : null,
        newReferrerSupportedDegree: isOther ? (m.supportedDegree || '').trim() || null : null,
      });
      if (res.data?.requiresApproval) {
        // Snapshot for the admin: who's already paid and how much (shown on the
        // approval card/modal). Falls back to the name we already have.
        setChangeRefModal(s => ({ ...s, phase: 'approval', submitting: false,
          previousReferrerName: res.data.previousReferrerName || s.currentReferrer || '',
          previousPaidCommission: Number(res.data.previousPaidCommission) || 0,
        }));
        return;
      }
      setChangeRefModal({ isOpen: false, appointmentId: null, patientName: '', currentReferrer: '', newName: '', newContact: '', isDoctor: true, supportedByDoctor: '', supportedSpecialty: '', supportedDegree: '', email: '', specialty: '', degree: '', address: '', phase: 'edit', reason: '', submitting: false });
      refreshAppointments();
      showNotif('success', 'REFERRER UPDATED', 'The referral commission now credits the corrected referrer.');
    } catch (e) {
      setChangeRefModal(s => ({ ...s, submitting: false }));
      showNotif('error', 'UPDATE FAILED', e.response?.data?.message || e.response?.data?.error || 'Could not change the referrer. Please try again.');
    }
  };

  const submitChangeReferrerApproval = async () => {
    const m = changeRefModal;
    if (!m.reason.trim() || !m.appointmentId) return;
    setChangeRefModal(s => ({ ...s, submitting: true }));
    try {
      await apiClient.post('/approvals', {
        type: 'CHANGE_REFERRER',
        title: `${m.patientName || 'Patient'} — referrer → ${m.newName.trim()}`,
        appointmentId: m.appointmentId,
        payload: JSON.stringify((() => {
          const isSelfRef = m.newName.trim().toLowerCase() === 'self';
          const isOther = m.isDoctor === false && !isSelfRef;
          return {
            newReferrerName: withDoctorPrefix(m.newName, m.isDoctor),
            newReferrerContact: m.newContact.trim() || null,
            newReferrerIsDoctor: m.isDoctor,
            newReferrerSupportedByDoctor: isOther ? (m.supportedByDoctor || '').trim() : null,
            newReferrerEmail: isSelfRef ? null : (m.email || '').trim() || null,
            newReferrerSpecialty: (!isSelfRef && m.isDoctor) ? (m.specialty || '').trim() || null : null,
            newReferrerDegree: (!isSelfRef && m.isDoctor) ? (m.degree || '').trim() || null : null,
            newReferrerAddress: isSelfRef ? null : (m.address || '').trim() || null,
            newReferrerSupportedSpecialty: isOther ? (m.supportedSpecialty || '').trim() || null : null,
            newReferrerSupportedDegree: isOther ? (m.supportedDegree || '').trim() || null : null,
            // Snapshot of who's already credited + how much commission they've
            // been PAID — shown to the admin so they know approving re-points
            // that paid amount to the new referrer.
            previousReferrerName: m.previousReferrerName || m.currentReferrer || null,
            previousPaidCommission: Number(m.previousPaidCommission) || 0,
          };
        })()),
        reason: m.reason.trim(),
      });
      window.dispatchEvent(new Event('1rad_approvals_changed'));   // update the nav badge immediately
      setChangeRefModal({ isOpen: false, appointmentId: null, patientName: '', currentReferrer: '', newName: '', newContact: '', isDoctor: true, supportedByDoctor: '', supportedSpecialty: '', supportedDegree: '', email: '', specialty: '', degree: '', address: '', phase: 'edit', reason: '', submitting: false });
      setErrorModal({ isOpen: true, title: '✅ Sent for approval', message: 'An admin will review this referrer change in Admin Approval.' });
    } catch (e) {
      setChangeRefModal(s => ({ ...s, submitting: false }));
      showNotif('error', 'COULD NOT SEND', e.response?.data?.message || e.response?.data?.error || 'Please try again.');
    }
  };

  const [notifModal, setNotifModal] = useState({ isOpen: false, type: 'info', title: '', message: '' });
  const showNotif = (type, title, message) => setNotifModal({ isOpen: true, type, title, message });
  const [tokenPrintData, setTokenPrintData] = useState(null);
  // Resolved tokenized URL for the printable QR — fetched whenever a token
  // slip is opened so the patient's QR scan reaches the public endpoint with
  // a signature instead of an anonymous Guid (which would be rejected).
  const [tokenPrintQrUrl, setTokenPrintQrUrl] = useState('');
  useEffect(() => {
    let cancelled = false;
    if (!tokenPrintData) { setTokenPrintQrUrl(''); return; }
    const id = tokenPrintData.appointmentId || tokenPrintData.id;
    if (!id) { setTokenPrintQrUrl(''); return; }
    // Render the tokenless URL straight away so the QR has something to
    // show during the brief fetch. Swap in the signed URL once it arrives.
    setTokenPrintQrUrl(`${window.location.origin}/track/${id}`);
    getTrackingUrl(id).then(url => {
      if (!cancelled && url) setTokenPrintQrUrl(url);
    });
    return () => { cancelled = true; };
  }, [tokenPrintData]);
  const [printDropdownId, setPrintDropdownId] = useState(null);

  const [bookingStep, setBookingStep] = useState(1);
  const [currentPage, setCurrentPage] = useState(1);
  const listTopRef = useRef(null);
  const [pinnedDate, setPinnedDate] = useState(() => localStorage.getItem('pinnedBookingDate') || null);
  const [newBooking, setNewBooking] = useState({
    patientId: '',
    service: '',
    modality: 'ULTRASOUND',
    date: pinnedDate || getTodayString(),
    doctor: '',
    notes: '',
    amount: '',
    referralCutValue: 0,
    priority: 'ROUTINE', // STAT / URGENT / ROUTINE — drives worklist sort
    // Multi-service support (step 3). The single-service inputs above
    // model the "in progress" draft line; addedServices is the list
    // already committed via the "Add to visit" button. On submit we
    // combine the two so a visit can carry multiple scans (X-ray + CT
    // + USG together). Each entry: { serviceName, modality, amount,
    // referralCutValue }.
    addedServices: [],
  });

  // ── Quick-add a service to the catalogue during booking ───────────────────
  // When the chosen modality has no matching service yet, the front desk can
  // save a new one (name + price + max referral) so it's reusable. The backend
  // does the smart upsert (create-with-template / price an unpriced service /
  // return an already-priced one) — we just send the three fields and refresh.
  const [quickAddBusy, setQuickAddBusy] = useState(false);
  const handleQuickAddService = async () => {
    const modality = String(newBooking.modality || '').trim().toUpperCase();
    const serviceName = String(newBooking.service || '').trim();
    const amount = Number(newBooking.amount) || 0;
    const referralCutValue = Number(newBooking.referralCutValue) || 0;

    if (!modality)        { showNotif('error', 'MODALITY REQUIRED', 'Select a modality before adding a service.'); return; }
    if (!serviceName)     { showNotif('error', 'SERVICE NAME REQUIRED', 'Enter the service / procedure name first.'); return; }
    if (!(amount > 0))    { showNotif('error', 'PRICE REQUIRED', 'Enter a price greater than ₹0 for this service.'); return; }
    if (referralCutValue < 0 || referralCutValue > amount) {
      showNotif('error', 'INVALID REFERRAL', 'The referral amount must be between ₹0 and the service price.'); return;
    }

    setQuickAddBusy(true);
    try {
      const res = await apiClient.post('/finance/registry/quick-add', { modality, serviceName, amount, referralCutValue });
      if (res.data?.success) {
        const svc = res.data.data;
        // Refresh the catalogue cache so the new service is selectable and
        // auto-fills its price on subsequent bookings. The liveQuery on
        // serviceRegistry picks it up automatically.
        try {
          const reg = await apiClient.get('/finance/registry');
          await snapshotServiceCharges(reg.data);
        } catch { /* non-fatal — the booking can still proceed with the draft */ }
        // Keep the draft populated (name/price/referral already match) so the
        // user can tap "Add this service to the visit" next.
        setNewBooking(prev => ({
          ...prev,
          amount: svc?.amount ?? prev.amount,
          referralCutValue: svc?.referralCutValue ?? prev.referralCutValue,
        }));
        showNotif('success', 'SERVICE ADDED', `“${serviceName}” is now in your ${modality} catalogue.`);
      }
    } catch (err) {
      if (!err.response) {
        showNotif('error', 'NETWORK ERROR', 'Could not reach the server. Check your connection and try again.');
      } else if (err.response.status === 403) {
        showNotif('error', 'NOT ALLOWED', 'Your role cannot add services to the catalogue. Ask an admin to add it.');
      } else {
        showNotif('error', 'COULD NOT ADD', err.response?.data?.error || 'The service could not be added. Please try again.');
      }
    } finally {
      setQuickAddBusy(false);
    }
  };

  // ── Quick-add a service to the catalogue during an EDIT ───────────────────
  // Parity with handleQuickAddService (booking). When you MODIFY a visit and add
  // a modality+service that isn't in the catalogue yet, this saves it (name +
  // price + max referral) so the backend creates the service AND the modality's
  // report template. Without it, a service added via the edit modal had no
  // template (reporting matches templates by service name) and no referral box —
  // the two symptoms this fixes. Reads the edit draft instead of newBooking.
  const [editQuickAddBusy, setEditQuickAddBusy] = useState(false);
  const handleEditQuickAddService = async () => {
    const modality = String(editingAppointment?.modality || '').trim().toUpperCase();
    const serviceName = String(editingAppointment?.service || '').trim();
    const amount = Number(editingAppointment?.amount) || 0;
    const referralCutValue = Number(editingAppointment?.referralCutValue) || 0;

    if (!modality)        { showNotif('error', 'MODALITY REQUIRED', 'Select a modality before adding a service.'); return; }
    if (!serviceName)     { showNotif('error', 'SERVICE NAME REQUIRED', 'Enter the service / procedure name first.'); return; }
    if (!(amount > 0))    { showNotif('error', 'PRICE REQUIRED', 'Enter a price greater than ₹0 for this service.'); return; }
    if (referralCutValue < 0 || referralCutValue > amount) {
      showNotif('error', 'INVALID REFERRAL', 'The referral amount must be between ₹0 and the service price.'); return;
    }

    setEditQuickAddBusy(true);
    try {
      const res = await apiClient.post('/finance/registry/quick-add', { modality, serviceName, amount, referralCutValue });
      if (res.data?.success) {
        const svc = res.data.data;
        // Refresh the catalogue cache so the new service is selectable and
        // auto-fills its price/referral on subsequent picks (its template now
        // exists, so reporting can match it by name).
        try {
          const reg = await apiClient.get('/finance/registry');
          await snapshotServiceCharges(reg.data);
        } catch { /* non-fatal — the edit can still proceed with the draft */ }
        // Keep the draft populated (name/price/referral already match) so the
        // user can tap "Add another service" next.
        setEditingAppointment(prev => ({
          ...prev,
          amount: svc?.amount ?? prev.amount,
          referralCutValue: svc?.referralCutValue ?? prev.referralCutValue,
        }));
        showNotif('success', 'SERVICE ADDED', `“${serviceName}” is now in your ${modality} catalogue.`);
      }
    } catch (err) {
      if (!err.response) {
        showNotif('error', 'NETWORK ERROR', 'Could not reach the server. Check your connection and try again.');
      } else if (err.response.status === 403) {
        showNotif('error', 'NOT ALLOWED', 'Your role cannot add services to the catalogue. Ask an admin to add it.');
      } else {
        showNotif('error', 'COULD NOT ADD', err.response?.data?.error || 'The service could not be added. Please try again.');
      }
    } finally {
      setEditQuickAddBusy(false);
    }
  };

  const [newPatient, setNewPatient] = useState({
    name: '', mobile: '', age: '', ageUnit: 'Y', gender: 'Female',
    village: '', block: '', district: '', address: '', sourceOfInfo: '', referrerId: null,
    // Inline referral-source capture for a brand-new (free-typed) referrer.
    referrerContact: '', referrerAddress: ''
  });
  const [duplicatePatient, setDuplicatePatient] = useState(null);
  // Live duplicate detection (fuzzy name + exact phone) over the offline cache.
  const [patientDuplicates, setPatientDuplicates] = useState([]);
  const [dupDismissed, setDupDismissed] = useState(false);
  const [referrerSuggestions, setReferrerSuggestions] = useState([]);

  const [referrers, setReferrers] = useState([]);
  const [viewAppointment, setViewAppointment] = useState(null);
  const [isAddingReferrer, setIsAddingReferrer] = useState(false);
  const [newReferrer, setNewReferrer] = useState({ name: '', contact: '', address: '' });
  const [referrerSearchValue, setReferrerSearchValue] = useState('');
  const [serviceRegistry, setServiceRegistry] = useState([]);
  // Test types this centre actually offers (its price list), not every modality
  // there is — falls back to the full list until the price list has loaded.
  const offeredModalities = useMemo(() => {
    const have = new Set((serviceRegistry || []).map(r => String(r.modality || r.Modality || '').trim().toUpperCase()).filter(Boolean));
    if (have.size === 0) return MODALITIES;
    return [...MODALITIES.filter(m => have.has(m)), ...[...have].filter(m => !MODALITIES.includes(m))];
  }, [serviceRegistry]);
  const [showMobileFilters, setShowMobileFilters] = useState(false);
  const [showBookingValidation, setShowBookingValidation] = useState(false);
  const drawerBodyRef = useRef(null);

  useEffect(() => {
    const handleClickOutside = () => setPrintDropdownId(null);
    window.addEventListener('click', handleClickOutside);
    return () => window.removeEventListener('click', handleClickOutside);
  }, []);

  useEffect(() => {
    if (drawerBodyRef.current) {
      drawerBodyRef.current.scrollTop = 0;
    }
  }, [bookingStep, isBookingOpen]);

  // On step 2 (Clinical Configuration), default the Lead Specialist to the
  // first available doctor if none is chosen yet — covers the case where the
  // doctor list finishes loading after the user has advanced.
  useEffect(() => {
    if (bookingStep === 2 && doctors.length > 0) {
      setNewBooking(prev => (prev.doctor ? prev : { ...prev, doctor: doctors[0] }));
    }
  }, [bookingStep, doctors]);

  // Patient search now goes through the offline-first cache. The actual
  // network pull is the SyncEngine's job; this function only exists to
  // trigger an immediate delta-pull (e.g. right after creating a new
  // patient) so the freshly-created row turns up in the drawer search
  // without waiting for the next 30s tick. Reactive list rendering is
  // handled by the liveQuery effect below.
  const fetchPatients = useCallback(async () => {
    try { await syncNow(['patients']); } catch (_err) { /* engine already logs */ }
  }, []);

  // Referrers are no longer offline-cached — this always hits the live API.
  const fetchReferrers = useCallback(async (query) => {
    try {
      const response = await apiClient.get('/referrers', {
        params: { search: query }
      });
      setReferrers(response.data);
    } catch (error) {
      console.error('Failed to fetch referrers:', error);
    }
  }, []);

  // Debounced referrer search for the booking "Referred By" field. Firing a
  // /referrers request on every keystroke flooded the API and made the field
  // lag; coalesce to one request 300ms after the user stops typing.
  const referrerSearchTimer = useRef(null);
  const searchReferrers = useCallback((query) => {
    if (referrerSearchTimer.current) clearTimeout(referrerSearchTimer.current);
    referrerSearchTimer.current = setTimeout(() => fetchReferrers(query), 300);
  }, [fetchReferrers]);

  // Personnel processing — runs against either the live API response or
  // the cached snapshot from the offline fallback. Extracted so both
  // paths render the SAME owner details + specialist list (a bug in this
  // helper would have shown up twice otherwise).
  const applyPersonnel = useCallback((allPersonnel) => {
    if (!Array.isArray(allPersonnel)) return;

    let owner = allPersonnel.find(u => {
      const roles = (u.roles || u.Roles || []).map(r => String(r).toLowerCase());
      return roles.includes('admindoctor');
    });
    if (!owner) {
      owner = allPersonnel.find(u => {
        const roles = (u.roles || u.Roles || []).map(r => String(r).toLowerCase());
        return roles.includes('admin');
      });
    }
    if (owner) {
      setOwnerDetails({
        name: owner.fullName || owner.FullName || 'Owner',
        contact: owner.mobile || owner.Mobile || owner.phoneNumber || owner.PhoneNumber || '+91 XXXXXXXXXX',
        email: owner.email || owner.Email || 'contact@1rad.health'
      });
    }

    // A "specialist" is ONLY someone with a genuine doctor/radiologist role.
    // The old logic used "anyone NOT in [admin, technician, receptionist,
    // accountant]" — which wrongly swept every CUSTOM ROLE into the doctor
    // list, so custom-role users showed up as selectable specialists and got
    // assigned to appointments as the doctor. A positive match fixes that:
    // custom roles (and any non-clinical role) are no longer treated as doctors.
    const isDoctorRole = (r) => {
      const lower = String(r).toLowerCase().replace(/\s+/g, '');
      return lower.includes('doctor') || lower.includes('radiolog');
    };
    let specialists = allPersonnel.filter(p => {
      const rawRoles = p.roles || p.Roles || [];
      return rawRoles.some(isDoctorRole);
    }).map(p => p.fullName || p.FullName || 'UNKNOWN_STAFF');

    // Safety net: only if the centre has NO doctor-roled user at all do we fall
    // back to listing everyone, so the booking flow can still assign someone.
    if (specialists.length === 0) {
      specialists = allPersonnel.map(p => p.fullName || p.FullName || 'UNKNOWN_STAFF');
    }

    setDoctors(specialists);
  }, []);

  // Reactive reference data. The doctor dropdown and the service-price list
  // render straight from the local cache; the sync engine refreshes those
  // snapshots every cycle, so a newly-added doctor or an edited price appears
  // here on its own — no page reload, no manual refresh — whether the change
  // was made on this device or another one.
  useEffect(() => {
    const subDoctors = watchPersonnel().subscribe({
      next: (rows) => { if (Array.isArray(rows) && rows.length) applyPersonnel(rows); },
      error: (err) => console.warn('[AppointmentBoard] personnel liveQuery error', err),
    });
    const subPrices = watchServiceCharges().subscribe({
      next: (rows) => setServiceRegistry(Array.isArray(rows) ? rows : []),
      error: (err) => console.warn('[AppointmentBoard] service-charges liveQuery error', err),
    });
    return () => { subDoctors.unsubscribe(); subPrices.unsubscribe(); };
  }, [applyPersonnel, activeCenterId]);

  // Personnel is a small slow-changing list — no delta sync engine pull.
  // Snapshot the response on success; fall back to the snapshot on failure.
  // The cache survives reload and powers the booking drawer's specialist
  // dropdown during a brief outage so the booking flow never stalls on
  // "who is this patient referred to".
  // Warm the cache from the server. Rendering is driven by the watchPersonnel
  // subscription below — this just refreshes the snapshot the watch reads, so
  // there's a single rendering path and a price/doctor change made anywhere
  // flows in automatically. On failure we keep the last good snapshot.
  const fetchDoctors = useCallback(async () => {
    try {
      const response = await apiClient.get('/personnel');
      await snapshotPersonnel(response.data);
    } catch (error) {
      console.warn('Failed to refresh personnel — keeping offline snapshot.', error);
    }
  }, []);

  const fetchServiceRegistry = useCallback(async () => {
    try {
      const response = await apiClient.get('/finance/registry');
      await snapshotServiceCharges(response.data);
    } catch (error) {
      console.error('Failed to refresh service registry — keeping offline snapshot.', error);
    }
  }, []);

  // Live worklist. Every tab reads straight from the backend (no local cache):
  // TODAY / FUTURE / PAST are different windows over the same appointments
  // endpoint, kept fresh by polling. A mutation just calls refreshAppointments()
  // to pull whatever changed right away.
  const liveArgs = useMemo(() => {
    if (activeTab === 'TODAY') {
      return { mode: 'today', dateIso: filters.date, status: filters.status };
    }
    if (activeTab === 'FUTURE') {
      return { mode: 'future', status: filters.status };
    }
    // PAST (the archive tab)
    let range = {};
    if (archiveFilterMode === 'YESTERDAY') {
      range = { startIso: YESTERDAY, endIso: YESTERDAY };
    } else if (archiveFilterMode === 'RANGE') {
      range = { startIso: pastDateRange.start, endIso: pastDateRange.end };
    }
    return { mode: 'past', ...range, status: filters.status };
  }, [activeTab, filters.date, filters.status, archiveFilterMode, pastDateRange.start, pastDateRange.end, YESTERDAY]);

  const {
    rows: liveRows,
    loading: listLoading,
    loadingMore: listLoadingMore,
    refresh: refreshAppointments,
    reload: reloadAppointments,
    patchRow,
    mergeRows,
  } = useLiveAppointments(liveArgs);

  // Adapt API rows to the shape the rest of this component expects: alias
  // displayId → id, patientIdentifier → ptid, and apply the "future booking"
  // status normalisation.
  const appointments = useMemo(() => {
    const today = getTodayString();
    return liveRows.map((a) => {
      const appDate = a.dateTime ? a.dateTime.split('T')[0] : null;
      const isFuture = appDate && appDate > today;
      const current = a.status ? a.status.toLowerCase() : 'scheduled';
      return {
        ...a,
        id: a.displayId,
        appointmentId: a.appointmentId,
        ptid: a.patientIdentifier,
        tokenNo: a.tokenNo ?? a.dailyTokenNumber ?? null,
        status: isFuture ? 'future' : (current === 'future' ? 'scheduled' : current),
      };
    });
  }, [liveRows]);

  useEffect(() => {
    fetchServiceRegistry();
  }, [fetchServiceRegistry, activeCenterId]);

  // Historical usage feed for the "most used services per modality"
  // quick-picks — a recent sample of this hospital's bookings (last ~6 months,
  // newest first, one page) rather than every appointment ever. Live, fetched
  // once per centre; row-level Services now ride along on list rows.
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const since = new Date(Date.now() - 180 * 24 * 3600 * 1000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
        const res = await apiClient.get('/appointments', { params: { startDate: since, pageSize: 1000 }, suppressErrorToast: true });
        const items = Array.isArray(res.data) ? res.data : (res.data?.items || []);
        if (alive) setStatsAppointments(items);
      } catch (err) {
        console.warn('[AppointmentBoard] usage stats fetch failed', err?.message || err);
      }
    })();
    return () => { alive = false; };
  }, [activeCenterId]);

  // Patient drawer search — subscribes to the local cache. Below 3 chars we
  // intentionally render an empty list (the legacy behaviour), so the
  // drawer doesn't dump every cached patient on a single-letter typo.
  useEffect(() => {
    if (drawerSearchQuery.length <= 2) {
      setPatients([]);
      return undefined;
    }
    const sub = watchPatients({ query: drawerSearchQuery, limit: 50 }).subscribe({
      next: (rows) => setPatients(rows),
      error: (err) => console.warn('[AppointmentBoard] patient liveQuery error', err),
    });
    return () => sub.unsubscribe();
  }, [drawerSearchQuery]);

  // ── Live PATIENT duplicate detection ──────────────────────────────────────
  // As the operator types the name/mobile for a NEW registration, fuzzy-match
  // against the offline cache and surface probable duplicates. Debounced so we
  // don't hit Dexie on every keystroke. Skipped once a patient is selected.
  useEffect(() => {
    if (newBooking.patientId) { setPatientDuplicates([]); return undefined; }
    const name = (newPatient.name || '').trim();
    if (name.length < 3) { setPatientDuplicates([]); return undefined; }
    let cancelled = false;
    const handle = setTimeout(async () => {
      try {
        const candidates = await findDuplicateCandidates({ name, mobile: newPatient.mobile, limit: 60 });
        const ranked = rankPatientDuplicates(
          { name, mobile: newPatient.mobile, age: newPatient.age, gender: newPatient.gender },
          candidates,
        );
        if (!cancelled) setPatientDuplicates(ranked);
      } catch (err) {
        if (!cancelled) setPatientDuplicates([]);
        console.warn('[DEDUPE] patient candidate scan failed', err?.message || err);
      }
    }, 280);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [newPatient.name, newPatient.mobile, newPatient.age, newPatient.gender, newBooking.patientId]);

  // Reset the "not a duplicate" dismissal whenever the name changes materially,
  // so a fresh name re-arms detection.
  useEffect(() => { setDupDismissed(false); }, [newPatient.name]);

  // ── Live REFERRER "did you mean" ──────────────────────────────────────────
  // Fuzzy-match the typed referral source against all cached referrers so a
  // near-duplicate ("Dr Sharma" vs "Dr. Sharmaa") is caught before a second
  // partner record is created. Skipped once an existing referrer is selected.
  useEffect(() => {
    if (newPatient.referrerId) { setReferrerSuggestions([]); return undefined; }
    const name = (newPatient.referredBy || '').trim();
    if (name.length < 3) { setReferrerSuggestions([]); return undefined; }
    let cancelled = false;
    const handle = setTimeout(() => {
      try {
        // Referrers are no longer offline-cached — rank against the already
        // live-fetched `referrers` list (populated by fetchReferrers('') on
        // mount) instead of a separate Dexie read.
        const ranked = rankReferrerDuplicates(name, referrers || []);
        // Drop an exact (already-typed) name — only suggest genuine variants.
        if (!cancelled) setReferrerSuggestions(ranked.filter(s => (s.referrer.name || '').toLowerCase() !== name.toLowerCase()));
      } catch (err) {
        if (!cancelled) setReferrerSuggestions([]);
      }
    }, 280);
    return () => { cancelled = true; clearTimeout(handle); };
  }, [newPatient.referredBy, newPatient.referrerId, referrers]);

  const fetchRegistry = useCallback(async () => {
    try {
      const res = await apiClient.get('/finance/registry');
      await snapshotServiceCharges(res.data);
    } catch (err) {
      console.error('[FINANCE] Registry refresh failed — keeping offline snapshot.', err);
    }
  }, []);

  useEffect(() => {
    fetchReferrers('');
    fetchDoctors();
    fetchRegistry();
  }, [fetchReferrers, fetchDoctors, fetchRegistry, activeCenterId]);


  // --- DERIVED ---
  const appointmentsForTab = useMemo(() => {
    return appointments.filter(app => {
      const appDate = app.dateTime ? app.dateTime.split('T')[0] : app.date;
      const currentToday = getTodayString();
      
      if (activeTab === 'TODAY') {
        return appDate === currentToday;
      } else if (activeTab === 'FUTURE') {
        return !appDate || appDate > currentToday;
      } else {
        if (appDate >= currentToday && activeTab === 'PAST') return false;
        if (archiveFilterMode === 'YESTERDAY') {
          return appDate === YESTERDAY;
        } else if (archiveFilterMode === 'RANGE') {
          return appDate && appDate >= pastDateRange.start && appDate <= pastDateRange.end;
        }
        return true;
      }
    });
  }, [appointments, activeTab, pastDateRange, archiveFilterMode, TODAY, YESTERDAY]);

  const filteredAppointments = useMemo(() => {
    return appointmentsForTab.filter(app => {
      // Search now also matches the referred person and the service/test name(s)
      // across every service line on the visit (Scenario 08).
      const q = searchQuery.trim().toLowerCase();
      const serviceText = [app.service, app.modality, ...((app.services || []).map(s => s.serviceName || s.service || s.modality))]
        .filter(Boolean).join(' ').toLowerCase();
      const matchesSearch = !q ||
                            (app.patientName?.toLowerCase() || '').includes(q) ||
                            (app.mobile || '').includes(searchQuery) ||
                            (app.id || '').includes(searchQuery) ||
                            tokenMatches(app, q) ||
                            (app.referredBy?.toLowerCase() || '').includes(q) ||
                            serviceText.includes(q);
      const matchesStatus = filters.status === 'ALL' || app.status === filters.status;
      // Multi-service rollout: filter picks up a visit whose ANY service
      // line matches the chosen modality. matchesAnyModality also
      // tolerates v1 rows that don't carry a services[] array yet.
      const matchesModality = matchesAnyModality(app, filters.modality);
      const matchesDoctor = filters.doctor === 'ALL' || app.doctor === filters.doctor;
      // "Not arrived" quick filter — show only patients who are booked but
      // haven't been marked arrived yet, so the front desk can find and check
      // them in fast. Un-arrived = still in a pre-arrival status.
      const isNotArrived = ['', 'scheduled', 'booked', 'future'].includes((app.status || '').toLowerCase());
      const matchesArrival = !filters.notArrived || isNotArrived;
      return matchesSearch && matchesStatus && matchesModality && matchesDoctor && matchesArrival;
    });
  }, [appointmentsForTab, searchQuery, filters]);

  // Derived validation
  const isMobileValid = /^\d{10}$/.test(newPatient.mobile);
  // Mobile is OPTIONAL now — only block if a number was entered but isn't a
  // full 10 digits. Name + age remain required.
  const isNewPatientIncomplete = !newBooking.patientId &&
    (!newPatient.name.trim() || !newPatient.age.trim() || (newPatient.mobile.length > 0 && !isMobileValid));
  // Referrer mobile (inline new-referrer capture) — optional, 10-digit if present.
  const isReferrerContactValid = !newPatient.referrerContact || /^\d{10}$/.test(newPatient.referrerContact);
  // When the referral is an "Other person" (agent), the supporting doctor is
  // mandatory — it becomes the report's "Referred By". Block the step until it's
  // filled. (Only applies once a referral name has been entered.)
  const isSupportedDoctorMissing =
    !!newPatient.referredBy?.trim() &&
    newPatient.referredBy.trim().toLowerCase() !== 'self' &&
    newPatient.referrerIsDoctor === false &&
    !String(newPatient.referrerSupportedByDoctor || '').trim();

  // Step 1 (Patient Identity + Referral) is complete only when a patient is
  // identified, a referrer is named (MANDATORY — use the Self / walk-in button
  // when there's none), any agent's supporting doctor is filled, and a typed
  // referrer mobile is valid. Gates the "Proceed → Clinical Config" button.
  const isReferrerMissing = !String(newPatient.referredBy || '').trim();
  const isPatientStepIncomplete =
    isNewPatientIncomplete ||
    isReferrerMissing ||
    isSupportedDoctorMissing ||
    !isReferrerContactValid;

  // Most-used services per modality, derived from this centre's recent
  // appointments. Powers the quick-pick suggestion chips in step 2 so the
  // operator can tap the common studies instead of typing every time.
  const mostUsedByModality = useMemo(() => {
    const counts = {}; // MODALITY -> { serviceName -> count }
    // Count across ALL historical appointments for this hospital (not just the
    // active-tab slice) so the top picks reflect real usage. Fall back to the
    // on-screen slice until the full-cache feed has emitted.
    const source = (statsAppointments && statsAppointments.length) ? statsAppointments : (appointments || []);
    for (const app of source) {
      const lines = getServiceLines(app);
      const entries = (lines && lines.length)
        ? lines
        : [{ serviceName: app?.service, modality: app?.modality }];
      for (const ln of entries) {
        const mod  = String(ln?.modality || app?.modality || '').toUpperCase();
        const name = (ln?.serviceName || '').trim();
        if (!mod || !name) continue;
        counts[mod] = counts[mod] || {};
        counts[mod][name] = (counts[mod][name] || 0) + 1;
      }
    }
    const result = {};
    for (const mod of Object.keys(counts)) {
      // Top 3 most-USED services for this modality, ranked by how many times
      // they've actually been booked (highest count first).
      result[mod] = Object.entries(counts[mod])
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([name]) => name);
    }
    return result;
  }, [statsAppointments, appointments]);

  // Top 3 most-frequent referring persons (by how many appointments name them),
  // for one-tap quick-add under the Referred By field.
  const topReferrers = useMemo(() => {
    const counts = {};
    for (const app of appointments || []) {
      const name = (app?.referredBy || '').trim();
      if (!name) continue;
      counts[name] = (counts[name] || 0) + 1;
    }
    return Object.entries(counts)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([name]) => name);
  }, [appointments]);

  // Reset page on filter change
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filters, activeTab, archiveFilterMode, pastDateRange]);

  const isInitialMount = useRef(true);
  // Auto-scroll on page change

  const handlePageChange = (newPage) => {
    setCurrentPage(newPage);
    if (listTopRef.current) {
      listTopRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  };

  // Busy days (~200 visits): the compact list shows 50 one-line visits a page on
  // desktop; the full cards (5 a page) are one click away. Phones keep the cards.
  const [listView, setListViewState] = useState(() => {
    try { return localStorage.getItem('ab_list_view') || 'compact'; } catch { return 'compact'; }
  });
  const setListView = (v) => { setListViewState(v); setCurrentPage(1); try { localStorage.setItem('ab_list_view', v); } catch { /* per-device convenience only */ } };
  const compactList = !isMobile && listView === 'compact';
  const itemsPerPage = compactList ? 50 : isMobile ? 10 : 5;
  const totalPages = Math.ceil(filteredAppointments.length / itemsPerPage);
  // PAST used to render the WHOLE filtered list regardless of page (while
  // still computing totalPages/showing page controls as if it were paged) —
  // every past visit for the selected range got built into a full row
  // component on every render, with the page buttons doing nothing visible.
  // Paginating it the same as every other tab fixes both the dead controls
  // and the unbounded render cost.
  const paginatedAppointments = filteredAppointments.slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage);

  // Single pass instead of 9 separate O(n) .filter() scans over
  // appointmentsForTab (unbounded on the PAST tab) run directly in the
  // render body on every render; memoized so it only re-runs when the
  // underlying tab data actually changes.
  const stats = useMemo(() => {
    const s = {
      total: appointmentsForTab.length,
      expected: 0, noShow: 0, arrived: 0, scanning: 0, scanned: 0,
      reporting: 0, finalized: 0, delivered: 0, cancelled: 0,
    };
    for (const a of appointmentsForTab) {
      const status = a.status?.toLowerCase();
      if (status === 'scheduled' || status === 'booked') s.expected++;
      else if (status === 'no_show' || status === 'noshow') s.noShow++;
      else if (status === 'confirmed') s.arrived++;
      else if (status === 'in_progress') s.scanning++;
      else if (status === 'scanned' || status === 'completed') s.scanned++;
      else if (status === 'reporting') s.reporting++;
      else if (status === 'reported') s.finalized++;
      else if (status === 'delivered') s.delivered++;
      else if (status === 'cancelled') s.cancelled++;
    }
    return s;
  }, [appointmentsForTab]);
  const activeCount = stats.total - stats.cancelled;
  const activeRate = stats.total > 0 ? Math.round((activeCount / stats.total) * 100) : 0;
  const completionRate = activeCount > 0 ? Math.round(((stats.finalized + stats.delivered) / activeCount) * 100) : 0;

  // --- HANDLERS ---
  const handleAction = async (id, actionOrStatus, cancelReason) => {
    const app = appointments.find(a => a.id === id || a.appointmentId === id);
    if (!app) return;

    let newStatus = '';
    if (actionOrStatus === 'CONFIRM') newStatus = 'confirmed';
    else if (actionOrStatus === 'START') newStatus = 'in_progress';
    else if (actionOrStatus === 'COMPLETE') newStatus = 'completed';
    else if (actionOrStatus === 'CANCEL') newStatus = 'cancelled';
    else if (actionOrStatus === 'DELIVER') newStatus = 'delivered';
    else if (actionOrStatus === 'REPORTING') {
      navigate(`/reporting/${app.appointmentId}`);
      return;
    }
    else newStatus = actionOrStatus.toLowerCase(); // Direct status update

    if (!isOnline) {
      showNotif('error', 'NO CONNECTION', 'You are offline — status changes need a live connection. Please reconnect and try again.');
      return;
    }

    // Instant in-memory feedback (the next refresh below is authoritative).
    patchRow(app.appointmentId, (a) => ({ ...a, status: newStatus }));

    try {
      const response = await apiClient.patch(`/appointments/${app.appointmentId}/status`, `"${newStatus}"`, {
        headers: { 'Content-Type': 'application/json' }
      });

      const result = response.data;
      if (result && result.notAllowed) {
        // Rollback the in-memory status since it was not allowed by the business rule
        reloadAppointments();

        if (result.requiresApproval) {
          // Scenario 04 — a PAID appointment isn't a dead end: capture a reason
          // and route it to the admin Approvals queue instead of just locking.
          setCancelApprovalModal({ isOpen: true, appointmentId: app.appointmentId, patientName: app.patientName || '', referredBy: app.referredBy || '', reason: '', submitting: false });
        } else {
          setErrorModal({
            isOpen: true,
            title: "🔒 Cancellation Locked",
            message: result.message || "Cannot cancel appointment at this time."
          });
        }
      } else {
        // Surface the server-assigned arrival token immediately so it's visible
        // the instant the patient is marked arrived — no waiting for the delta
        // sync to land. The sync below then reconciles the canonical row.
        const tok = result?.dailyTokenNumber;
        if (tok != null) {
          patchRow(app.appointmentId, (a) => ({ ...a, status: newStatus, dailyTokenNumber: tok }));
        }
        // Arrived → celebrate with a success popup showing the token, patient and
        // services so the front desk gets clear, immediate confirmation.
        if (actionOrStatus === 'CONFIRM') {
          const lines = getServiceLines(app);
          setArrivedModal({
            open: true,
            tokenNo: tok ?? app.tokenNo ?? null,
            patientName: app.patientName || 'Patient',
            mobile: app.mobile || '',
            app: app,
            services: lines.map(l => ({ modality: l.modality, serviceName: l.serviceName })),
          });
          celebrate();
        }
        // Why it was cancelled goes on the visit's notes, so it can be read later.
        if (actionOrStatus === 'CANCEL' && cancelReason) {
          addAppointmentComment(app.appointmentId, `${tr('ab.cx.note')}: ${cancelReason}`).catch(() => {});
        }
        refreshAppointments();
      }
    } catch (error) {
      console.error('Failed to update status:', error);

      // Restore the canonical rows (undoes the in-memory status patch)
      reloadAppointments();

      if (error.response) {
        const serverMessage = error.response.data?.error || error.response.data?.message || error.response.data;
        setErrorModal({
          isOpen: true,
          title: "Validation Failure",
          message: serverMessage || "Could not update status."
        });
      } else {
        setErrorModal({
          isOpen: true,
          title: "No Connection",
          message: "Could not reach the server, so the status was not changed. Please check your connection and try again."
        });
      }
    }
  };

  // Hand over one study's report (multi-study visits). Uses the per-study
  // status endpoint; the server rolls the visit up to Delivered once every
  // live study has been handed over.
  const handleDeliverService = async (app, line) => {
    if (!isOnline) {
      showNotif('error', 'NO CONNECTION', 'You are offline — handing over a report needs a live connection.');
      return;
    }
    try {
      await apiClient.patch(`/appointments/${app.appointmentId}/services/${line.id}/status`, { status: 'DELIVERED' });
      patchRow(app.appointmentId, (a) => ({
        ...a,
        services: (a.services || []).map(s => (s.id === line.id ? { ...s, status: 'DELIVERED', deliveredAt: new Date().toISOString() } : s)),
      }));
      reloadAppointments();
    } catch (err) {
      showNotif('error', 'NOT HANDED OVER', err?.response?.data?.message || 'Could not mark this report as handed over. Please try again.');
    }
  };

  const getNextAction = (status) => {
    switch (status) {
      case 'scheduled':   
      case 'booked':      
        return { action: 'CONFIRM', label: 'ARRIVED', color: '#10b981', icon: '✅' };
      case 'reported':    
        return { action: 'DELIVER', label: 'DELIVER', color: '#0369a1', icon: '📬' };
      default: 
        return null;
    }
  };

  const handleAddPatient = async (e) => {
    e.preventDefault();
    const payload = {
      fullName: newPatient.name,
      mobile: newPatient.mobile,
      age: buildPatientAge(newPatient.age, newPatient.ageUnit),
      gender: newPatient.gender,
      village: newPatient.village,
      block: newPatient.block,
      district: newPatient.district,
      address: newPatient.address,
      sourceOfInfo: newPatient.sourceOfInfo
    };

    // Stable key shared by the online create and the outbox fallback so a
    // lost-response retry can't register the patient twice.
    const idemKey = crypto.randomUUID();

    if (!isOnline) {
      const tempId = `temp-${Date.now()}`;
      await addToOutbox('PATIENT_CREATE', { ...payload, tempId }, idemKey);
      showNotif('info', 'QUEUED FOR SYNC', 'Patient profile has been saved and will synchronize automatically when connection is restored.');
      setNewBooking(prev => ({ ...prev, patientId: tempId }));
      setIsAddPatientOpen(false);
      return;
    }

    try {
      const response = await apiClient.post('/patients', payload, { headers: { 'Idempotency-Key': idemKey } });
      const patientId = response.data.patientId;
      setIsAddPatientOpen(false);
      setNewPatient({ name: '', mobile: '', age: '', ageUnit: 'Y', gender: 'Female', village: '', block: '', district: '', address: '', referredBy: '', sourceOfInfo: '', referrerId: null, referrerContact: '', referrerAddress: '' });
      setNewBooking(prev => ({ ...prev, patientId }));
      fetchPatients('');
    } catch (error) {
      console.error('Failed to add patient:', error);
      if (!error.response) {
         const tempId = `temp-${Date.now()}`;
         await addToOutbox('PATIENT_CREATE', { ...payload, tempId }, idemKey);
         setNewBooking(prev => ({ ...prev, patientId: tempId }));
         setIsAddPatientOpen(false);
      }
    }
  };

  // Step 1 -> Step 2 of the booking flow: validates the patient/referrer,
  // registers a new patient (or syncs an existing one) and advances. Shared by
  // the desktop drawer and the mobile flow so both end up with a real patientId
  // before handleBookAppointment runs.
  const handleProceedToDetails = async () => {
    if (isNewPatientIncomplete) {
      setShowBookingValidation(true);
      return;
    }
    if (isReferrerMissing) {
      showNotif('warning', 'REFERRED BY REQUIRED', 'Please enter who referred this patient. Use the “Self / walk-in” button if there is no referrer.');
      return;
    }
    if (isSupportedDoctorMissing) {
      showNotif('warning', 'DOCTOR NAME REQUIRED', 'Please enter the supporting doctor for this referral before continuing.');
      return;
    }

    // Referral source: a brand-new (free-typed) name with an
    // optional mobile that, if present, must be 10 digits. Create
    // it so the booking links to a real referrerId. Best-effort —
    // if the create fails we still proceed with the free-text name.
    if (!isReferrerContactValid) {
      showNotif('error', 'INVALID REFERRER MOBILE', 'Referral source mobile must be exactly 10 digits, or left blank.');
      return;
    }
    let resolvedReferrerId = newPatient.referrerId;
    if (!resolvedReferrerId && newPatient.referredBy.trim() && isOnline) {
      try {
        const refRes = await apiClient.post('/referrers', {
          name: newPatient.referredBy.trim(),
          contact: newPatient.referrerContact || '',
          address: newPatient.referrerAddress || '',
        });
        resolvedReferrerId = refRes.data?.referrerId || refRes.data?.id || null;
        if (resolvedReferrerId) {
          setNewPatient(prev => ({ ...prev, referrerId: resolvedReferrerId }));
          fetchReferrers('');
        }
      } catch (err) {
        console.warn('[REFERRER] Inline create failed; proceeding with free-text name.', err?.message || err);
      }
    }

    // Case A: NEW PATIENT (Registration).
    // Offline-first — if the device is offline
    // OR the request fails with no response
    // (network drop / DNS hiccup), generate a
    // temp ID, queue PATIENT_CREATE in the
    // outbox, and let the booking flow
    // continue. The SyncEngine drains the
    // outbox on reconnect and rewrites the
    // tempId on the linked APPOINTMENT_CREATE.
    if (!newBooking.patientId && newPatient.name.trim()) {
      const patientPayload = {
        fullName: newPatient.name,
        mobile: newPatient.mobile,
        age: buildPatientAge(newPatient.age, newPatient.ageUnit) || '0',
        gender: newPatient.gender,
        village: newPatient.village,
        block: newPatient.block,
        district: newPatient.district,
        address: newPatient.address,
        sourceOfInfo: newPatient.sourceOfInfo,
        referrerId: resolvedReferrerId,
      };

      // One stable key for this registration — shared by
      // the online attempt and the outbox fallback so a
      // lost-response retry can't create the patient twice.
      const patientIdemKey = crypto.randomUUID();
      if (!isOnline) {
        const tempId = `temp-${Date.now()}`;
        await addToOutbox('PATIENT_CREATE', { ...patientPayload, tempId }, patientIdemKey);
        setNewBooking(prev => ({ ...prev, patientId: tempId }));
        showNotif('info', 'QUEUED FOR SYNC', 'Patient profile saved locally. Will register on the server when connection is restored.');
      } else {
        try {
          const response = await apiClient.post('/patients', patientPayload, { headers: { 'Idempotency-Key': patientIdemKey } });
          const patientId = response.data.patientId;
          if (!patientId) throw new Error("API returned invalid patient identity");
          setNewBooking(prev => ({...prev, patientId}));
          fetchPatients('');
        } catch (error) {
          console.error('Failed to auto-register patient:', error);
          // Network-level failure → queue to
          // outbox and continue. Only block
          // when the server actually responded
          // with a validation error.
          if (!error.response) {
            const tempId = `temp-${Date.now()}`;
            await addToOutbox('PATIENT_CREATE', { ...patientPayload, tempId }, patientIdemKey);
            setNewBooking(prev => ({ ...prev, patientId: tempId }));
            showNotif('info', 'QUEUED FOR SYNC', 'Network unavailable. Patient profile saved locally and will sync when reconnected.');
          } else {
            const serverMsg = error.response?.data?.error
              || error.response?.data?.message
              || 'Patient registration could not be completed.';
            showNotif('error', 'REGISTRATION FAILED', serverMsg);
            return;
          }
        }
      }
    }
    // Case B: EXISTING PATIENT (Demographic Sync).
    // Best-effort — skip silently when offline,
    // queue a PATIENT_UPDATE only if the user
    // actually changed something. The booking
    // continues regardless (a server-side
    // demographic update is not critical for
    // proceeding with the visit).
    else if (newBooking.patientId && !String(newBooking.patientId).startsWith('temp-')) {
      const updatePayload = {
        patientId: newBooking.patientId,
        fullName: newPatient.name,
        mobile: newPatient.mobile,
        age: buildPatientAge(newPatient.age, newPatient.ageUnit) || '0',
        gender: newPatient.gender,
        village: newPatient.village,
        block: newPatient.block,
        district: newPatient.district,
        address: newPatient.address,
        sourceOfInfo: newPatient.sourceOfInfo,
        referrerId: resolvedReferrerId,
      };
      if (!isOnline) {
        try { await addToOutbox('PATIENT_UPDATE', updatePayload); } catch (_) { /* non-blocking */ }
      } else {
        try {
          await apiClient.put(`/patients/${newBooking.patientId}`, updatePayload);
        } catch (error) {
          console.error('Failed to sync existing patient demographics:', error);
          if (!error.response) {
            try { await addToOutbox('PATIENT_UPDATE', updatePayload); } catch (_) { /* non-blocking */ }
          }
        }
      }
    }

    // Advance to Clinical Configuration. Default the Lead
    // Specialist to the first available doctor so step 2
    // opens with a selection already made.
    setNewBooking(prev => ({
      ...prev,
      doctor: prev.doctor || (doctors && doctors.length > 0 ? doctors[0] : '')
    }));
    setBookingStep(2);
    setShowBookingValidation(false);
  };

  const handleBookAppointment = async () => {
    // 1. Validate Patient Identity
    if (!newBooking.patientId) {
      showNotif('error', 'PATIENT REQUIRED', 'No patient has been selected. Please select or add a patient in Phase 1 before proceeding.');
      setBookingStep(1);
      return;
    }
    // A patient created while the connection was down is still a client-side
    // placeholder id ("temp-…") until its queued registration reaches the
    // server. Appointments are created live now, so booking against that id
    // would fail — stop with a clear reason instead.
    if (String(newBooking.patientId).startsWith('temp-')) {
      showNotif('warning', 'PATIENT NOT SYNCED YET', 'This patient was registered while offline and has not reached the server yet. Wait a moment for it to sync (or re-select the patient) and try again.');
      return;
    }

    // 2. Validate Service/Procedure — either the draft line is filled OR
    //    the user has already added at least one service via "Add to visit".
    const hasDraftService = !!(newBooking.service && newBooking.service.trim());
    const hasAddedService = (newBooking.addedServices || []).length > 0;
    if (!hasDraftService && !hasAddedService) {
      showNotif('error', 'SERVICE REQUIRED', 'Add at least one service. This field is mandatory for billing and reporting.');
      return;
    }

    // 3. Validate Specialist
    if (!newBooking.doctor) {
      showNotif('error', 'SPECIALIST REQUIRED', 'No Lead Specialist assigned. Every appointment requires a supervising physician.');
      return;
    }
    // Referred By is mandatory on every booking — the referral source drives
    // commission and reporting. For a walk-in, the "🏥 Self / walk-in" button
    // fills this with "Self", so the field is never legitimately blank.
    if (!String(newPatient.referredBy || '').trim()) {
      showNotif('error', 'REFERRED BY REQUIRED', 'Please enter who referred this patient. Use the “Self / walk-in” button if there is no referrer.');
      return;
    }
    // When the referral is NOT a doctor, the supporting doctor name is required.
    if (newPatient.referredBy?.trim() && newPatient.referredBy.trim().toLowerCase() !== 'self' && newPatient.referrerIsDoctor === false && !String(newPatient.referrerSupportedByDoctor || '').trim()) {
      showNotif('error', 'DOCTOR NAME REQUIRED', 'Please enter the supporting doctor name for this referral.');
      return;
    }
    // Defense-in-depth: the Lead Specialist must be a real doctor on the centre's
    // roster — never a custom-role/non-clinical user. `doctors` is already filtered
    // to genuine doctor roles, so anything outside it is rejected (catches stale
    // selections or hand-edited values).
    if (doctors.length > 0 && !doctors.includes(newBooking.doctor)) {
      showNotif('error', 'INVALID SPECIALIST', 'The Lead Specialist must be a registered doctor. Please pick a doctor from the list.');
      return;
    }

    // 4. Validate Date (Safety Check)
    if (!newBooking.date) {
      showNotif('error', 'DATE REQUIRED', 'Appointment date is undefined. Please select a valid appointment date.');
      return;
    }

    const now = new Date();
    const pad = (num) => String(num).padStart(2, '0');
    const timePart = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
    const localDateTimeStr = `${newBooking.date}T${timePart}`;

    // Build the full service-line list. addedServices are everything the
    // user has already committed via "Add to visit"; the draft inputs
    // (newBooking.service / .modality / .amount / .referralCutValue) are
    // appended as the final line so they don't get lost if the user hit
    // submit without clicking "Add" first. We then de-dup defensively in
    // case the user double-clicked.
    const draftHasService = !!String(newBooking.service || '').trim();
    const serviceLines = [
      ...(newBooking.addedServices || []),
      ...(draftHasService ? [{
        serviceName:      String(newBooking.service || '').trim(),
        modality:         String(newBooking.modality || '').trim().toUpperCase(),
        amount:           Number(newBooking.amount) || 0,
        referralCutValue: Number(newBooking.referralCutValue) || 0,
      }] : []),
    ].filter(s => s.serviceName);

    const primary = serviceLines[0] || {
      serviceName: '', modality: '', amount: 0, referralCutValue: 0,
    };

    // ── DUPLICATE-APPOINTMENT PRE-CHECK (instant + works offline) ──────
    // Mirrors the server rule so a duplicate is caught before the API call:
    // same patient identity (name + age + gender) + same service line on the
    // same date, non-cancelled. Reads the locally-cached worklist.
    {
      const bookDate = (localDateTimeStr || '').split('T')[0];
      const normTxt = (s) => String(s ?? '').trim().toLowerCase();
      const ageDigits = (s) => { const m = String(s ?? '').match(/\d+/); return m ? m[0] : ''; };
      const newName = normTxt(newPatient.name);
      const newAge = ageDigits(newPatient.age);
      const newGender = normTxt(newPatient.gender);
      const newServiceSet = new Set(serviceLines.map(l => `${normTxt(l.modality)}|${normTxt(l.serviceName)}`));

      const dup = (newName && bookDate) ? (appointments || []).find(a => {
        if (String(a.status || '').toLowerCase() === 'cancelled') return false;
        if ((a.dateTime ? a.dateTime.split('T')[0] : '') !== bookDate) return false;
        if (normTxt(a.patientName) !== newName) return false;
        if (ageDigits(a.patientAge) !== newAge) return false;
        if (normTxt(a.patientGender) !== newGender) return false;
        return getServiceLines(a).some(l => newServiceSet.has(`${normTxt(l.modality)}|${normTxt(l.serviceName)}`));
      }) : null;

      if (dup) {
        const t = dup.dateTime ? new Date(dup.dateTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        const tok = dup.tokenNo || dup.dailyTokenNumber;
        const pid = dup.patientIdentifier || dup.ptid;
        const ref = dup.displayId || dup.id;
        showNotif('warning', 'DUPLICATE APPOINTMENT',
          `This patient already has an appointment ${t ? `at ${t} ` : ''}today for the same service.` +
          `${tok ? ` Token No: ${tok}.` : ''}${pid ? ` Patient ID: ${pid}.` : ''}${ref ? ` Reference: ${ref}.` : ''}` +
          ` Please verify before booking again.`);
        return;
      }
    }

    const payload = {
      patientId: newBooking.patientId,
      // Scalar fields kept for backward compat with v1 servers (older
      // API builds without step 2) and the offline outbox replay path.
      // The server's CreateAppointmentCommand prefers `services` when
      // present and falls back to these scalars otherwise.
      service:  primary.serviceName,
      modality: primary.modality,
      amount:   primary.amount,
      referralCutValue: primary.referralCutValue,
      // Multi-service shape — what new servers will use.
      services: serviceLines,
      dateTime: localDateTimeStr,
      type: 'scheduled',
      doctor: newBooking.doctor,
      referredBy: withDoctorPrefix(newPatient.referredBy, newPatient.referrerIsDoctor),
      referredContact: newPatient.referrerContact || referrers.find(r => r.name === newPatient.referredBy)?.contact || '',
      referredAddress: newPatient.referrerAddress || referrers.find(r => r.name === newPatient.referredBy)?.address || '',
      // Referral source (payee-first). The referrer IS the payee; the type
      // decides which extra fields apply.
      referrerIsDoctor: newPatient.referrerIsDoctor !== false,
      referrerSupportedByDoctor: newPatient.referrerIsDoctor === false ? (newPatient.referrerSupportedByDoctor || '') : '',
      referrerSupportedSpecialty: newPatient.referrerIsDoctor === false ? (newPatient.referrerSupportedSpecialty || '') : '',
      referrerSupportedDegree: newPatient.referrerIsDoctor === false ? (newPatient.referrerSupportedDegree || '') : '',
      referrerEmail: newPatient.referrerIsDoctor !== false ? (newPatient.referrerEmail || '') : '',
      referrerSpecialty: newPatient.referrerIsDoctor !== false ? (newPatient.referrerSpecialty || '') : '',
      referrerDegree: newPatient.referrerIsDoctor !== false ? (newPatient.referrerDegree || '') : '',
      notes: newBooking.notes,
      priority: newBooking.priority || 'ROUTINE',
      // Fulfilling a doctor-portal booking request (see DoctorRequestsPanel) — the server marks
      // it SCHEDULED and links it to this appointment. undefined (not null) for an ordinary
      // booking, so an older server that doesn't know the field sees it simply absent.
      bookingRequestId: pendingBookingRequestId || undefined,
    };


    // Appointments are created live — there is no offline queue.
    if (!isOnline) {
      showNotif('error', 'NO CONNECTION', 'You are offline — booking an appointment needs a live connection. Please reconnect and try again.');
      return;
    }

    // One stable key for this booking so a "created server-side but the
    // response was lost" retry is deduped by the backend instead of double-booking.
    const idemKey = crypto.randomUUID();

    try {
      const res = await apiClient.post('/appointments', payload, { headers: { 'Idempotency-Key': idemKey } });

      // Pull the CANONICAL row (real displayId, token, server-formatted
      // dateTime, service lines) straight into the board so the new
      // appointment shows the moment it's created, without waiting for the
      // next poll.
      const newId = res?.data?.appointmentId;
      if (newId) {
        apiClient.get(`/appointments/${newId}`)
          .then(full => { if (full?.data?.appointmentId) mergeRows([full.data]); })
          .catch(() => { /* the refresh below still brings it */ });
      }

      celebrate();
      setIsBookingOpen(false);
      resetBooking();
      refreshAppointments();
      if (pendingBookingRequestId) loadDoctorRequestsCount();
    } catch (error) {

      console.error('Failed to book appointment:', error);
      if (!error.response) {
        showNotif('error', 'BOOKING FAILED', 'Could not reach the server, so the appointment was not created. Please check your connection and try again.');
      } else {
        // Surface the backend's reason — notably the duplicate-appointment
        // guard (409), which tells the front desk when/where the existing
        // appointment is so they can verify instead of double-booking.
        const detail = error?.response?.data?.message
          || error?.response?.data?.error
          || (typeof error?.response?.data === 'string' ? error.response.data : null);
        const isDuplicate = error?.response?.status === 409;
        showNotif(
          isDuplicate ? 'warning' : 'error',
          isDuplicate ? 'DUPLICATE APPOINTMENT' : 'BOOKING FAILED',
          detail || 'Appointment could not be created. Please check your connection and try again.'
        );
      }
    }
  };

  const resetBooking = () => {
    setBookingStep(1);
    setNewBooking({
      patientId: '',
      service: '',
      modality: 'ULTRASOUND',
      addedServices: [],
      date: pinnedDate || getTodayString(),
      doctor: doctors && doctors.length > 0 ? doctors[0] : '',
      notes: '',
      amount: '',
      referralCutValue: 0,
      // Reset to ROUTINE every time the form is opened — STAT must be a
      // conscious choice for the booker, never a sticky carry-over.
      priority: 'ROUTINE',
    });

    // Reset age unit to Years on every fresh booking — M / D must be a
    // conscious choice each time, never a sticky carry-over from a previous
    // booking (e.g. a baby's appointment leaving M selected for the next
    // adult patient by accident).
    setNewPatient({ name: '', mobile: '', age: '', ageUnit: 'Y', gender: 'Female', village: '', block: '', district: '', address: '', referredBy: '', sourceOfInfo: '', referrerId: null, referrerContact: '', referrerAddress: '' });
    setReferrerSearchValue('');
    setDrawerSearchQuery('');
    setShowBookingValidation(false);
    setPendingBookingRequestId(null);
  };

  // Pre-fill the New Appointment form from a doctor-portal request (DoctorRequestsPanel's "Book").
  // Staff still complete the form normally — patient dedup, Lead Specialist, service pricing are
  // all exactly as an ordinary booking; this only seeds the starting values.
  const openBookingFromRequest = (req) => {
    resetBooking();
    setNewPatient(prev => ({
      ...prev,
      name: req.patientName || '',
      mobile: req.mobile || '',
      age: req.age || '',
      gender: ['Male', 'Female', 'Other'].includes(req.gender) ? req.gender : prev.gender,
      referredBy: req.referrerName || '',
      referrerId: req.referrerId || null,
      referrerContact: req.referrerContact || '',
    }));
    setNewBooking(prev => ({
      ...prev,
      modality: req.modality ? req.modality.toUpperCase() : prev.modality,
      date: req.preferredDate || prev.date,
      notes: [req.serviceName ? `Requested: ${req.serviceName}` : '', req.notes].filter(Boolean).join(' — '),
    }));
    setPendingBookingRequestId(req.id);
    setDoctorRequestsOpen(false);
    setIsBookingOpen(true);
  };

  const openOldBooking = () => { resetBooking(); setIsBookingOpen(true); };
  const openNewVisit = (req = null) => {
    if (deskOld) { if (req) openBookingFromRequest(req); else openOldBooking(); return; }
    setDoctorRequestsOpen(false);
    setNewVisit({ open: true, request: req });
  };
  // The sheet has booked a visit: show it on the list at once and, when the patient is
  // already here, bring up the same token pop-up as pressing Arrived.
  const handleVisitBooked = async (done) => {
    setNewVisit({ open: false, request: null });
    celebrate();
    let row = null;
    if (done.appointmentId) {
      try {
        const full = await apiClient.get(`/appointments/${done.appointmentId}`);
        if (full?.data?.appointmentId) { row = full.data; mergeRows([row]); }
      } catch { /* the refresh below still brings it */ }
    }
    refreshAppointments();
    if (done.requestId) loadDoctorRequestsCount();
    if (done.arrived) {
      const tok = done.token ?? row?.dailyTokenNumber ?? row?.tokenNo ?? null;
      setArrivedModal({
        open: true, tokenNo: tok, patientName: done.patientName, mobile: done.mobile,
        app: row ? { ...row, id: row.displayId, ptid: row.patientIdentifier, tokenNo: tok, status: 'confirmed' } : null,
        services: done.services,
      });
    } else if (done.wantedArrive) {
      showNotif('warning', tr('nv.done.later', { name: done.patientName }), tr('nv.done.notArrived'));
    }
  };

  // Reusable for the post-booking refresh (called from an event handler, not an effect — see the
  // mount-only fetch just below for why that distinction matters here).
  const loadDoctorRequestsCount = useCallback(async () => {
    try {
      const res = await apiClient.get('/referrers/booking-requests', { params: { includeDecided: false } });
      setDoctorRequestsPendingCount((res?.data || []).length);
    } catch { /* best-effort badge — DoctorRequestsPanel surfaces a real error if opened */ }
  }, [setDoctorRequestsPendingCount]);

  // Mount-only: an inline IIFE (not `useEffect(() => { loadDoctorRequestsCount(); }, [...])`,
  // which the set-state-in-effect lint rule flags as indistinguishable from a stale-closure bug).
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiClient.get('/referrers/booking-requests', { params: { includeDecided: false } });
        if (active) setDoctorRequestsPendingCount((res?.data || []).length);
      } catch { /* best-effort badge */ }
    })();
    return () => { active = false; };
  }, []);

  const startEditingAppointment = async (appIn) => {
    let app = appIn;

    // The worklist row (Dexie cache, fed by the summary endpoint) can have a
    // stale or missing services[] — e.g. the post-booking healing GET
    // (handleBookAppointment above) is fire-and-forget and may never have
    // landed, leaving services[].id = null for an already-invoiced service.
    // The routine 30s poll can't repair this either: the summary DTO it pulls
    // doesn't carry services at all. Submitting a null id for an EXISTING
    // service makes the backend treat it as removed + re-added as new —
    // desyncing the invoice total from what's actually paid, silently
    // clawing back a referral commission that was already PAID out, or (if
    // the service has a report/scan attached) hard-blocking the ENTIRE edit
    // with a confusing error, all for a service the user never touched. So
    // refetch the canonical, id-bearing appointment before building the edit
    // form — this is the one place editing actually depends on those ids
    // being real — and refuse to open the drawer at all if that fails,
    // rather than silently risking any of the above on stale cached ids.
    if (!isOnline) {
      showNotif('warning', 'OFFLINE', 'Editing needs a live connection to load the latest appointment data. Please reconnect and try again.');
      return;
    }
    if (!appIn?.appointmentId) {
      showNotif('error', 'MISSING APPOINTMENT', 'This appointment could not be identified. Please refresh and try again.');
      return;
    }
    try {
      const full = await apiClient.get(`/appointments/${appIn.appointmentId}`);
      if (!full?.data?.appointmentId) {
        showNotif('error', 'COULD NOT LOAD', 'Could not load the latest appointment data. Please try again.');
        return;
      }
      app = { ...appIn, ...full.data };
      mergeRows([full.data]);
    } catch {
      showNotif('error', 'COULD NOT LOAD', 'Could not load the latest appointment data. Please check your connection and try again.');
      return;
    }

    const matchedRef = (referrers || []).find(r => (r.name || '').toLowerCase() === (app.referredBy || '').toLowerCase());
    const apptSupportDoc = app.supportedByDoctor || (matchedRef && matchedRef.isDoctor === false ? matchedRef.supportedByDoctor : '') || '';
    const supportDoc = apptSupportDoc
      ? (referrers || []).find(r => r.isDoctor !== false && (r.name || '').toLowerCase() === String(apptSupportDoc).toLowerCase())
      : null;
    const refProfile = matchedRef ? {
      referrerIsDoctor:        matchedRef.isDoctor !== false,
      referrerContact:         matchedRef.contact || app.referredContact || '',
      referrerSupportedByDoctor: apptSupportDoc,
      referrerSupportedSpecialty: supportDoc?.specialty || '',
      referrerSupportedDegree:    supportDoc?.degree || '',
      referrerEmail:           matchedRef.email || '',
      referrerSpecialty:       matchedRef.specialty || '',
      referrerDegree:          matchedRef.degree || '',
      referrerAddress:         matchedRef.address || app.referredAddress || '',
    } : {};

    const lines = getServiceLines(app);
    const primaryService = lines[0] || { serviceName: '', modality: app.modality || 'X-RAY', amount: 0, referralCutValue: 0, id: null };
    const remainingServices = lines.slice(1);

    const { value: ageVal, unit: ageUnitVal } = parsePatientAge(app.patientAge || app.age);

    const initialEditing = {
      ...app,
      ...refProfile,
      modality:         lines.length > 0 ? lines[lines.length-1].modality : (app.modality || 'X-RAY'),
      service:          '',
      amount:           0,
      referralCutValue: 0,
      _primaryServiceId: null,
      patientAgeValue:  ageVal || '',
      patientAgeUnit:   ageUnitVal || 'Y',
    };

    setEditingAppointment(initialEditing);

    setEditServices(lines.map(l => ({
      id:               l.id || null,
      serviceName:      l.serviceName,
      modality:         l.modality,
      amount:           l.amount,
      referralCutValue: l.referralCutValue,
      status:           l.status,
    })));

    editOriginalRef.current = {
      services: lines.map(l => ({ serviceName: l.serviceName, modality: l.modality, amount: l.amount })),
      doctor: app.doctor || '',
      referredBy: app.referredBy || '',
      dateTime: app.dateTime || null,
      patientName: app.patientName || '',
      mobile: app.mobile || '',
      priority: app.priority || 'ROUTINE',
    };
    setIsEditingOpen(true);
  };

  // Print the queue-token slip. On the desktop app with a thermal printer
  // configured (Billing → Control), it prints SILENTLY as ESC/POS (big token
  // number + QR). Otherwise — or if the printer errors — it opens the existing
  // token modal so a slip can still be printed via the dialog.
  const handlePrintToken = async (app) => {
    const cfg = getThermalConfig();
    // Only silent-print a real queue token once the patient has arrived. Before
    // arrival there's no token, so fall through to the modal slip (which shows a
    // "TOKEN ISSUED ON ARRIVAL" placeholder instead of a number).
    if (isPatientArrived(app) && cfg && (cfg.interface || cfg.transport)) {
      const solo = (getServiceLines(app)?.[0]) || {};
      // QR only when we have a real web origin (skip on desktop file://).
      let qr = null;
      try {
        if (typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) {
          qr = await getTrackingUrl(app.appointmentId || app.id);
        }
      } catch (_) {}
      const r = await printThermalToken({
        clinic: {
          name: activeCenter?.name || activeCenter?.hospitalName || '1RAD DIAGNOSTICS',
          address: activeCenter?.address || '',
        },
        token: (app.tokenNo ?? app.dailyTokenNumber) != null ? formatToken(app.tokenNo ?? app.dailyTokenNumber) : (app.id || '-'),
        patientName: app.patientName || '',
        patientId: app.patientIdentifier || app.ptid || app.patientId || '',
        // Age (yrs/months/days) + sex, combined on one line.
        ageSex: tokenAgeSex(app),
        // Referred-by with a doctor / other-person tag (omitted for Self).
        referredBy: tokenReferredBy(app),
        datetime: app.dateTime
          ? new Date(app.dateTime).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true })
          : '',
        service: solo.serviceName || app.service || '',
        modality: solo.modality || app.modality || '',
        qr,
        footer: ['PLEASE KEEP THIS TOKEN', 'THANK YOU'],
      });
      if (r?.ok) return; // printed silently — no modal needed
    }
    // Fallback: open the token modal (HTML slip / print dialog).
    setTokenPrintData(app);
  };

  // Open the print preview for a visit. When `serviceId` is supplied,
  // the GET fetches the service-scoped report (different services on a
  // multi-service visit have separate DiagnosticReport rows post-step-6)
  // and the ReportPreviewModal renders the patient banner + thank-you
  // line with THAT service's name + modality.
  const handlePreviewPrint = async (c, serviceId = null) => {
    try {
      setLoading(true);
      setPreviewAppointment(c);
      setPreviewServiceId(serviceId || null);

      const apptId = c.id || c.appointmentId;
      const url = serviceId
        ? `/Reporting/report/${apptId}?serviceId=${encodeURIComponent(serviceId)}`
        : `/Reporting/report/${apptId}`;

      const reportRes = await apiClient.get(url).catch(() => null);
      if (reportRes?.data?.success && reportRes.data.data) {
        const r = reportRes.data.data;
        setPreviewReport({
          mode: r.mode || 'Narrative Editor',
          text: r.findings || '',
          data: r.structuredData,
          impression: r.impression,
          advice: r.advice,
          isFinalized: r.isFinalized || c.status?.toLowerCase() === 'reported' || c.status?.toLowerCase() === 'completed'
        });
      } else {
        setPreviewReport({ mode: 'Narrative Editor', text: '', impression: '', isFinalized: false });
      }
      setIsPreviewOpen(true);
    } catch (err) {
      console.error('[APPOINTMENT] Preview preparation failed', err);
    } finally {
      setLoading(false);
    }
  };

  const handleEditAppointment = async (refundMode) => {
    if (!editingAppointment) return;
    if (isSavingEdit) return;   // double-submit guard — see isSavingEdit

    const draftHasService = !!String(editingAppointment.service || '').trim();
    const hasAddedService = (editServices || []).length > 0;

    if (!draftHasService && !hasAddedService) {
      showNotif('warning', 'SERVICE REQUIRED', 'At least one service is required. This is mandatory before saving.');
      return;
    }
    if (!editingAppointment.doctor) {
      showNotif('warning', 'SPECIALIST REQUIRED', 'No Lead Specialist assigned. Cannot save without a supervising physician.');
      return;
    }
    if (!String(editingAppointment.patientAgeValue || '').trim()) {
      showNotif('warning', 'AGE REQUIRED', 'Please enter the patient\'s age.');
      return;
    }
    // Mobile is OPTIONAL on edit — keep whatever the user typed (trimmed) and
    // never block the save on it.
    const editMobile = String(editingAppointment.mobile || '').trim();
    if (!String(editingAppointment.patientGender || '').trim()) {
      showNotif('warning', 'GENDER REQUIRED', 'Please select the patient\'s gender.');
      return;
    }
    // When the referral is NOT a doctor, the supporting doctor name is required.
    if (editingAppointment.referredBy?.trim() && editingAppointment.referredBy.trim().toLowerCase() !== 'self' && editingAppointment.referrerIsDoctor === false && !String(editingAppointment.referrerSupportedByDoctor || '').trim()) {
      showNotif('warning', 'DOCTOR NAME REQUIRED', 'Please enter the supporting doctor name for this referral.');
      return;
    }

    // Build the full services[] list.
    //
    // The primary line (the inputs at the top of the drawer) carries the
    // original AppointmentService.Id we stashed on open as
    // `_primaryServiceId` — sending it back tells the server's
    // reconciler to update that row in place (preserving its status,
    // TAT timestamps, attached report / study / commission rows)
    // instead of HARD-deleting and recreating it (a service dropped from
    // this list is a real, permanent SQL DELETE server-side, not a
    // soft-delete/tombstone — this `id` is the only thing preventing that
    // for a line the user isn't actually trying to remove).
    //
    // The remaining lines are whatever the user committed via "Add
    // another service". Existing rows carry their `id`; new rows have
    // `id: null`. Any pre-existing line the user removed in the UI is
    // simply absent here — the reconciler HARD-deletes anything not
    // present in the incoming array (after settling its billing/commission
    // records — see ReconcileServicesAsync server-side).
    const serviceLines = [
      ...(draftHasService ? [{
        id:               editingAppointment._primaryServiceId || null,
        serviceName:      String(editingAppointment.service || '').trim(),
        modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
        amount:           Number(editingAppointment.amount) || 0,
        referralCutValue: Number(editingAppointment.referralCutValue) || 0,
      }] : []),
      ...(editServices || []).map(l => ({
        id:               l.id || null,
        serviceName:      l.serviceName,
        modality:         (l.modality || '').toUpperCase(),
        amount:           Number(l.amount) || 0,
        referralCutValue: Number(l.referralCutValue) || 0,
      })),
    ].filter(s => s.serviceName);

    // Guard: a single visit can't carry the same modality + service twice. Catches
    // a duplicate left in the primary draft alongside an identical queued line even
    // if the user never clicked "Add to visit". (Same modality, different service
    // name is allowed.)
    {
      const seen = new Set();
      for (const s of serviceLines) {
        const k = `${String(s.modality || '').trim().toLowerCase()}|${String(s.serviceName || '').trim().toLowerCase()}`;
        if (seen.has(k)) {
          showNotif('warning', 'DUPLICATE SERVICE', 'This visit has the same modality & service added more than once. Please remove the duplicate before saving.');
          return;
        }
        seen.add(k);
      }
    }

    const primary = serviceLines[0] || {
      serviceName: '', modality: '', amount: 0, referralCutValue: 0,
    };

    // Moving an ARRIVED (possibly paid) visit to a FUTURE date voids its bill and
    // returns any money collected. Ask the operator how to refund the first time
    // through; the chosen mode is sent to the server (which voids + refunds).
    const newDay = new Date(editingAppointment.dateTime); newDay.setHours(0, 0, 0, 0);
    const todayDay = new Date(); todayDay.setHours(0, 0, 0, 0);
    const movingToFuture = newDay.getTime() > todayDay.getTime();
    if (movingToFuture && isPatientArrived(editingAppointment) && refundMode === undefined) {
      setFutureRefundModal(true);
      return;
    }

    setIsSavingEdit(true);
    // Build the edit body up-front so it can be replayed verbatim as the approval
    // payload when the server blocks the edit (a paid-commission service removal).
    const editBody = {
        appointmentId: editingAppointment.appointmentId,
        patientId: editingAppointment.patientId,
        // Reschedule-to-future refund choice (WALLET | CASH); null when not moving
        // a paid visit to the future.
        refundMode: refundMode || null,
        // Scalar fields kept for v1-server backward compat (mirror the
        // first line). The server prefers `services` when present.
        service:  primary.serviceName,
        modality: primary.modality,
        amount:   primary.amount,
        referralCutValue: primary.referralCutValue,
        // Multi-service shape — what new servers reconcile against.
        services: serviceLines,
        dateTime: editingAppointment.dateTime,
        doctor: editingAppointment.doctor,
        priority: editingAppointment.priority || 'ROUTINE',
        notes: editingAppointment.notes,
        referredBy: withDoctorPrefix(editingAppointment.referredBy, editingAppointment.referrerIsDoctor),
        // Contact applies to both a doctor and an agent payee.
        referredContact: editingAppointment.referrerContact || '',
        // Referral source (payee-first). Send the type only when known so an
        // untouched referral keeps its existing type on the server.
        referrerIsDoctor: editingAppointment.referrerIsDoctor === undefined ? null : editingAppointment.referrerIsDoctor,
        referrerSupportedByDoctor: editingAppointment.referrerIsDoctor === false ? (editingAppointment.referrerSupportedByDoctor || '') : '',
        referrerSupportedSpecialty: editingAppointment.referrerIsDoctor === false ? (editingAppointment.referrerSupportedSpecialty || '') : '',
        referrerSupportedDegree: editingAppointment.referrerIsDoctor === false ? (editingAppointment.referrerSupportedDegree || '') : '',
        referrerEmail: editingAppointment.referrerIsDoctor !== false ? (editingAppointment.referrerEmail || '') : '',
        referrerSpecialty: editingAppointment.referrerIsDoctor !== false ? (editingAppointment.referrerSpecialty || '') : '',
        referrerDegree: editingAppointment.referrerIsDoctor !== false ? (editingAppointment.referrerDegree || '') : '',
        referrerAddress: editingAppointment.referrerAddress || '',
        patientName: editingAppointment.patientName,
        mobile: editMobile,
        patientAge: buildPatientAge(editingAppointment.patientAgeValue, editingAppointment.patientAgeUnit),
        patientGender: editingAppointment.patientGender,
        address: editingAppointment.address || '',
        village: editingAppointment.village || '',
        block: editingAppointment.block || '',
        district: editingAppointment.district || '',
        sourceOfInfo: editingAppointment.sourceOfInfo || '',
        // Review A7: the version of the visit this form was opened on. The server
        // refuses the edit (409) if someone changed the visit in the meantime,
        // instead of silently undoing their change.
        rowVersion: editingAppointment.rowVersion || null,
    };
    try {
      const editResp = await apiClient.put(`/appointments/${editingAppointment.appointmentId}`, editBody);

      // The server may PAUSE the edit instead of applying it:
      //   • requiresRefundChoice — removing a paid service left the bill overpaid;
      //     ask the operator wallet vs cash, then re-submit with that refundMode.
      //   • requiresApproval — a removed service still has a referral commission
      //     that's already been PAID OUT; this is routed to admin approval and is
      //     NOT applied here. Keep the dialog open so they can adjust or escalate.
      const editData = editResp?.data || {};
      if (editData.requiresRefundChoice) {
        setOverpayRefundModal({ open: true, amount: Number(editData.overpayAmount) || 0 });
        return; // dialog stays open; the modal re-submits with a refund mode
      }
      if (editData.requiresApproval) {
        // Removing a service whose referral commission was already PAID → route to
        // the Approvals queue. Stash the exact edit body so the admin's approval
        // replays it server-side (paid cut clawed back, patient overpay returned).
        setEditApprovalModal({
          isOpen: true,
          appointmentId: editingAppointment.appointmentId,
          patientName: editingAppointment.patientName || '',
          message: editData.message || '',
          body: editBody,
          refundMode: 'WALLET',
          reason: '',
          submitting: false,
        });
        return; // not applied — pending approval
      }

      // Pull the CANONICAL row (reconciled services + amounts) into the board so
      // it reflects the add/remove immediately instead of showing the PREVIOUS
      // services/billing until the next poll.
      const editedApptId = editingAppointment.appointmentId;
      // Wait for both refreshes before reporting success, so navigating to
      // Revenue right after can't expose pre-edit data.
      await Promise.all([
        apiClient.get(`/appointments/${editedApptId}`)
          .then(full => full?.data?.appointmentId ? mergeRows([full.data]) : undefined)
          .catch(() => undefined),
        fetchPaidApptIds(),
      ]);

      // Build a precise "what changed" summary (pre-edit snapshot vs saved state)
      // for the success popup.
      const orig = editOriginalRef.current || {};
      const origServices = orig.services || [];
      const keyOf = s => `${String(s.modality || '').toUpperCase()}|${String(s.serviceName || '').trim().toLowerCase()}`;
      const origKeys = new Set(origServices.map(keyOf));
      const newKeys = new Set(serviceLines.map(keyOf));
      const changes = [];
      for (const s of serviceLines) if (!origKeys.has(keyOf(s))) changes.push({ type: 'added', text: `Added ${s.modality}: ${s.serviceName}` });
      for (const s of origServices) if (!newKeys.has(keyOf(s))) changes.push({ type: 'removed', text: `Removed ${s.modality}: ${s.serviceName}` });
      for (const s of serviceLines) {
        const o = origServices.find(x => keyOf(x) === keyOf(s));
        if (o && (Number(o.amount) || 0) !== (Number(s.amount) || 0)) changes.push({ type: 'changed', text: `${s.modality}: ${s.serviceName} ₹${(Number(o.amount) || 0).toLocaleString()} → ₹${(Number(s.amount) || 0).toLocaleString()}` });
      }
      if ((orig.doctor || '') !== (editingAppointment.doctor || '')) changes.push({ type: 'changed', text: `Doctor → ${editingAppointment.doctor || '—'}` });
      if ((orig.referredBy || '') !== (editingAppointment.referredBy || '')) changes.push({ type: 'changed', text: `Referred by → ${editingAppointment.referredBy || '—'}` });
      if (orig.dateTime && editingAppointment.dateTime && new Date(orig.dateTime).toDateString() !== new Date(editingAppointment.dateTime).toDateString())
        changes.push({ type: 'changed', text: `Date → ${new Date(editingAppointment.dateTime).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}` });
      if ((orig.patientName || '') !== (editingAppointment.patientName || '')) changes.push({ type: 'changed', text: `Patient name → ${editingAppointment.patientName}` });
      if ((orig.mobile || '') !== (editMobile || '')) changes.push({ type: 'changed', text: `Mobile → ${editMobile}` });
      if ((orig.priority || 'ROUTINE') !== (editingAppointment.priority || 'ROUTINE')) changes.push({ type: 'changed', text: `Priority → ${editingAppointment.priority || 'ROUTINE'}` });
      if (changes.length === 0) changes.push({ type: 'changed', text: 'Details refreshed' });

      // Distinct "edit saved" flourish (cooler shimmer, not the booking confetti).
      celebrate('sparkle');
      setEditSuccessModal({
        open: true,
        patientName: editingAppointment.patientName || 'Patient',
        changes,
        services: serviceLines.map(s => ({ modality: s.modality, serviceName: s.serviceName })),
      });

      setIsEditingOpen(false);
      setEditingAppointment(null);
      setEditServices([]);
      refreshAppointments();
    } catch (error) {
      console.error('Failed to update appointment:', error);
      // Surface the actual backend reason so a real failure is diagnosable
      // instead of always blaming the connection.
      const detail = error?.response?.data?.error
        || error?.response?.data?.message
        || (typeof error?.response?.data === 'string' ? error.response.data : null)
        || error?.message;
      if (error?.response?.status === 409) {
        // Moving a visit onto a day where the patient already has the same test.
        if (/already has a visit/i.test(String(detail || ''))) { showNotif('error', 'SAME TEST THAT DAY', detail); return; }
        showNotif('error', 'VISIT CHANGED', detail
          || 'Someone else changed this visit after you opened it. Close and reopen it to see their changes, then make yours again.');
        return;
      }
      showNotif('error', 'UPDATE FAILED', detail
        ? `Could not update the appointment: ${detail}`
        : 'Could not update the appointment. Please check your connection and try again.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleAddReferrer = async (e) => {
    e.preventDefault();

    // Only the name is required. Contact is optional and unvalidated — we just
    // light-sanitize any digits the user typed so stored numbers stay tidy.
    let rawContact = (newReferrer.contact || '').trim();
    let digits = rawContact.replace(/\D/g, '');
    if (digits.startsWith('91') && digits.length === 12) {
      digits = digits.substring(2);
    } else if (digits.startsWith('0') && digits.length === 11) {
      digits = digits.substring(1);
    }
    const contactToSend = digits || rawContact;

    if (!newReferrer.name || newReferrer.name.trim().length < 1) {
      showNotif('error', 'INVALID NAME', 'Referrer name is required.');
      return;
    }

    try {
      const response = await apiClient.post('/referrers', {
        name: newReferrer.name,
        contact: contactToSend,
        address: newReferrer.address
      });
      
      const referrerId = response.data.referrerId || response.data.id;
      const savedReferrer = {
        referrerId: referrerId,
        id: referrerId,
        name: newReferrer.name,
        contact: contactToSend,
        address: newReferrer.address
      };
      
      // Update local state
      setReferrers(prev => [...prev, savedReferrer]);
      
      // Select the newly added referrer in both possible contexts
      setNewPatient(prev => ({ 
        ...prev, 
        referredBy: savedReferrer.name,
        referrerId: savedReferrer.referrerId
      }));
      if (editingAppointment) {
        setEditingAppointment(prev => ({ 
          ...prev, 
          referredBy: savedReferrer.name,
          referrerId: savedReferrer.referrerId
        }));
      }
      
      // Close modal and reset
      setIsAddingReferrer(false);
      setNewReferrer({ name: '', contact: '', address: '' });
      
    } catch (error) {
      console.error('Failed to add referrer:', error);
      const backendError = error.response?.data?.error || error.response?.data?.message;
      showNotif('error', 'REFERRER SAVE FAILED', backendError || 'Could not save referrer. Please verify your connection and try again.');
    }
  };


  // ============================================================
  //  INSTITUTIONAL PRINTING ENGINE (DESKTOP PARITY)
  // ============================================================
  const ghostPrint = (html) => {
    const isMobileDevice = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(navigator.userAgent) || window.innerWidth < 768;
    if (isMobileDevice) {
      const printWindow = window.open('', '_blank');
      if (printWindow) {
        printWindow.document.write(html);
        printWindow.document.close();
        setTimeout(() => {
          printWindow.focus();
          printWindow.print();
          setTimeout(() => {
            printWindow.close();
          }, 1000);
        }, 500);
      } else {
        showNotif('warning', 'POP-UPS BLOCKED', 'Please allow pop-ups for this site to enable printing on mobile devices.');
      }
    } else {
      const iframe = document.createElement('iframe');
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);
      iframe.contentDocument.write(html);
      iframe.contentDocument.close();
      
      setTimeout(() => {
        iframe.contentWindow.focus();
        iframe.contentWindow.print();
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 1000);
      }, 500);
    }
  };

  const handlePrintA4 = (inv) => {
    if (!inv) return;
    
    const itemsHtml = (inv.items || []).map(it => `
      <tr style="border-bottom: 1px solid #eee;">
        <td style="padding: 12px 0;">${it.description}</td>
        <td style="padding: 12px 0; text-align: center;">${it.quantity}</td>
        <td style="padding: 12px 0; text-align: right;">₹${it.amount.toLocaleString()}</td>
        <td style="padding: 12px 0; text-align: right; font-weight: bold;">₹${(it.amount * it.quantity).toLocaleString()}</td>
      </tr>
    `).join('');

    ghostPrint(`
      <html>
        <head>
          <title>1Rad Flow Invoice - ${inv.displayId}</title>
          <style>
            body { font-family: 'Inter', sans-serif; padding: 40px; color: #1e293b; }
            .header { display: flex; justify-content: space-between; margin-bottom: 40px; border-bottom: 2px solid #0f52ba; padding-bottom: 20px; }
            .hospital-info { font-weight: 900; }
            .invoice-meta { text-align: right; }
            .patient-box { background: #f8fafc; padding: 20px; border-radius: 12px; margin-bottom: 30px; border: 1px solid #e2e8f0; }
            table { width: 100%; border-collapse: collapse; margin-bottom: 40px; }
            th { text-align: left; font-size: 10px; text-transform: uppercase; color: #64748b; padding-bottom: 10px; border-bottom: 1px solid #e2e8f0; }
            .totals { float: right; width: 300px; }
            .total-row { display: flex; justify-content: space-between; padding: 8px 0; }
            .grand-total { border-top: 2px solid #0f52ba; margin-top: 10px; padding-top: 10px; font-size: 20px; font-weight: 950; color: #0f52ba; }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="hospital-info">
               <div style="font-size: 24px; color: #0f52ba;">${(activeCenter?.name || activeCenter?.hospitalName || '1RAD DIAGNOSTIC HUB').toUpperCase()}</div>
               <div style="font-size: 12px; color: #64748b; font-weight: 500; margin-top: 5px;">${activeCenter?.address || 'Strategic Healthcare Node'}</div>
               <div style="font-size: 12px; color: #64748b; font-weight: 500;">Contact: ${ownerDetails?.contact || activeCenter?.contactNo || '+91 XXXXXXXXXX'} | Email: ${ownerDetails?.email || 'contact@1rad.health'}</div>
               <div style="font-size: 10px; color: #94a3b8; text-transform: uppercase; font-weight: 700; margin-top: 4px;">REPRESENTATIVE: ${ownerDetails?.name || 'ADMINISTRATOR'}</div>
            </div>
            <div class="invoice-meta">
               <div style="font-size: 14px; font-weight: 950;">TAX INVOICE</div>
               <div style="font-size: 11px; color: #64748b; margin-top: 5px;">ID: ${inv.displayId}</div>
               <div style="font-size: 11px; color: #64748b;">DATE: ${new Date(inv.createdAt).toLocaleDateString()}</div>
            </div>
          </div>
          <div class="patient-box">
             <div style="font-size: 10px; font-weight: 950; color: #64748b; margin-bottom: 8px;">BILL_TO_PATIENT:</div>
             <div style="font-size: 18px; font-weight: 950;">${(inv.patientName || 'N/A').toUpperCase()}</div>
             <div style="font-size: 12px; color: #64748b; margin-top: 5px;">Patient ID: ${inv.patientIdentifier || inv.ptid || inv.patientId || 'N/A'}</div>
             <div style="font-size: 12px; color: #64748b; margin-top: 2px;">Ref. No (Referred By): ${inv.referrerName || inv.referenceNumber || 'N/A'}</div>
          </div>
          <table>
             <thead>
                <tr>
                   <th style="width: 50%;">SERVICE_DESCRIPTION</th>
                   <th style="text-align: center;">QTY</th>
                   <th style="text-align: right;">UNIT_PRICE</th>
                   <th style="text-align: right;">SUBTOTAL</th>
                </tr>
             </thead>
             <tbody>
                ${itemsHtml}
             </tbody>
          </table>
          <div class="totals">
             <div class="total-row">
                <span style="font-size: 12px; font-weight: 700;">GROSS_AGGREGATE</span>
                <span style="font-size: 12px; font-weight: 700;">₹${(inv.grossAmount || 0).toLocaleString()}</span>
             </div>
             <div class="total-row" style="color: #ef4444;">
                <span style="font-size: 12px; font-weight: 700;">DEDUCTION/DISCOUNT</span>
                <span style="font-size: 12px; font-weight: 700;">- ₹${(inv.discountAmount || 0).toLocaleString()}</span>
             </div>
             <div class="total-row grand-total">
                <span>NET_PAYABLE</span>
                <span>₹${(inv.totalAmount || 0).toLocaleString()}</span>
             </div>
             <div style="margin-top: 20px; font-size: 11px; font-weight: 900; color: #10b981; text-align: right;">
                STATUS: ${(inv.status || 'PAID').toUpperCase()}
             </div>
          </div>
          <div style="margin-top: 150px; font-size: 10px; color: #94a3b8; text-align: center; border-top: 1px solid #f1f5f9; padding-top: 20px;">
             This is a computer-generated diagnostic invoice. No physical signature required.<br/>
             1Rad Flow Powered by NexEagle
          </div>
        </body>
      </html>
    `);
  };

  const handlePrintThermal = (inv) => {
    if (!inv) return;
    
    const itemsHtml = (inv.items || []).map(it => `
      <div style="display: flex; justify-content: space-between; font-size: 12px; margin-bottom: 5px;">
        <span>${it.description} x${it.quantity}</span>
        <span>₹${((it.amount || 0) * (it.quantity || 0)).toLocaleString()}</span>
      </div>
    `).join('');

    ghostPrint(`
      <html>
        <head>
          <title>Receipt - ${inv.displayId}</title>
          <style>
            body { font-family: 'monospace'; padding: 10px; font-size: 12px; width: 72mm; }
            .center { text-align: center; }
            .divider { border-top: 1px dashed #000; margin: 10px 0; }
          </style>
        </head>
        <body>
          <div class="center" style="font-size: 16px; font-weight: bold;">${(activeCenter?.name || activeCenter?.hospitalName || '1RAD HUB').toUpperCase()}</div>
          <div class="center">${activeCenter?.address || ''}</div>
          <div class="center" style="font-size: 9px; font-weight: bold; margin-top: 2px;">TEL: ${ownerDetails?.contact || activeCenter?.contactNo || '+91 XXXXXXXXXX'} | EMAIL: ${ownerDetails?.email || 'contact@1rad.health'}</div>
          <div class="center" style="font-size: 9px; font-weight: bold;">REPRESENTATIVE: ${ownerDetails?.name || 'ADMINISTRATOR'}</div>
          <div class="divider"></div>
          <div style="font-weight: bold;">INV: ${inv.displayId}</div>
          <div>DATE: ${new Date(inv.createdAt).toLocaleString()}</div>
          <div class="divider"></div>
          <div style="font-weight: bold;">PATIENT: ${inv.patientName.toUpperCase()}</div>
          <div>PATIENT ID: ${inv.patientIdentifier || inv.ptid || inv.patientId || 'N/A'}</div>
          <div>REF. NO: ${inv.referrerName || inv.referenceNumber || 'N/A'}</div>
          <div class="divider"></div>
          ${itemsHtml}
          <div class="divider"></div>
          <div style="display: flex; justify-content: space-between; font-weight: bold;">
            <span>TOTAL AMOUNT</span>
            <span>₹${(inv.totalAmount || 0).toLocaleString()}</span>
          </div>
          <div class="divider"></div>
          <div class="center" style="margin-top: 20px; font-size: 10px; font-weight: bold;">
            THANK YOU FOR CHOOSING 1RAD FLOW
          </div>
          <div class="center" style="font-size: 8px; color: #555; margin-top: 15px; font-weight: bold; font-family: monospace; letter-spacing: 1px;">1RAD FLOW POWERED BY NEXEAGLE</div>
        </body>
      </html>
    `);
  };

  const handlePrintReceipt = (inv) => {
    if (!inv) return;
    
    ghostPrint(`
      <html>
        <head>
          <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">
          <style>
            @page { size: A4; margin: 0; }
            body { font-family: 'Inter', sans-serif; margin: 0; padding: 50px; color: #1e293b; background: #fff; }
            .container { max-width: 800px; margin: 0 auto; }
            
            /* Center Branding Header block (same style as A4 Invoice) */
            .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 4px solid #0f52ba; padding-bottom: 30px; margin-bottom: 40px; }
            .hospital-logo { width: 60px; height: 60px; background: #0f52ba; border-radius: 12px; display: flex; align-items: center; justify-content: center; color: white; font-weight: 900; font-size: 24px; margin-bottom: 15px; }
            .hospital-info h1 { font-size: 22px; font-weight: 900; color: #0f52ba; margin: 0; letter-spacing: -0.5px; }
            .hospital-info p { font-size: 11px; color: #64748b; margin: 4px 0; font-weight: 500; }
            .invoice-meta { text-align: right; }
            .invoice-title { font-size: 32px; font-weight: 900; color: #e2e8f0; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 2px; }
            .meta-grid { display: grid; grid-template-columns: auto auto; gap: 8px 20px; font-size: 11px; }
            .meta-label { font-weight: 800; color: #94a3b8; text-transform: uppercase; }
            .meta-value { font-weight: 700; color: #1e293b; }
            
            /* Payment Receipt details container below */
            .receipt-shell { border: 2px solid #0f52ba; border-radius: 24px; padding: 40px; position: relative; overflow: hidden; background: #f8fafc; border-top: 8px solid #0f52ba; }
            .receipt-title-box { font-size: 14px; font-weight: 900; color: #0f52ba; text-transform: uppercase; letter-spacing: 1px; border-bottom: 1px solid #e2e8f0; padding-bottom: 15px; margin-bottom: 25px; }
            
            .content-row { display: flex; margin-bottom: 15px; align-items: baseline; }
            .label { font-size: 10px; font-weight: 900; color: #94a3b8; text-transform: uppercase; min-width: 200px; }
            .value { font-size: 14px; font-weight: 700; color: #1e293b; border-bottom: 1px dashed #cbd5e1; flex-grow: 1; padding-bottom: 2px; }
            
            .payment-card { background: #f0f4ff; border-radius: 16px; padding: 25px; display: flex; justify-content: space-between; align-items: center; margin-top: 40px; border: 1px solid #dbeafe; }
            .amount-label { font-size: 10px; font-weight: 950; color: #0f52ba; text-transform: uppercase; }
            .amount-value { font-size: 28px; font-weight: 950; color: #0f52ba; }
            
            .watermark { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) rotate(-15deg); font-size: 120px; font-weight: 900; color: rgba(15, 82, 186, 0.03); z-index: 0; text-transform: uppercase; pointer-events: none; }
            .seal { position: absolute; bottom: 30px; right: 30px; width: 100px; height: 100px; border: 2px dashed rgba(15, 82, 186, 0.2); border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 8px; font-weight: 900; color: rgba(15, 82, 186, 0.2); text-align: center; padding: 10px; }
          </style>
        </head>
        <body>
          <div class="container">
            <!-- Proper Center Name Branding Header Block -->
            <div class="header">
              <div class="hospital-info">
                <div class="hospital-logo">1R</div>
                <h1>${(activeCenter?.name || activeCenter?.hospitalName || '1RAD DIAGNOSTICS').toUpperCase()}</h1>
                <p>${activeCenter?.address || 'Strategic Clinical Node'}</p>
                <p>CONTACT: ${ownerDetails?.contact || activeCenter?.contactNo || '+91 XXXXXXXXXX'} | EMAIL: ${ownerDetails?.email || 'contact@1rad.health'}</p>
                <p style="font-size: 10px; color: #94a3b8; text-transform: uppercase; font-weight: 700; margin-top: 2px;">REPRESENTATIVE: ${ownerDetails?.name || 'ADMINISTRATOR'}</p>
              </div>
              <div class="invoice-meta">
                <div class="invoice-title">RECEIPT</div>
                <div class="meta-grid">
                  <span class="meta-label">Receipt No:</span><span class="meta-value">REC/${inv.displayId}</span>
                  <span class="meta-label">Settlement Date:</span><span class="meta-value">${new Date(inv.createdAt).toLocaleDateString('en-GB', { day: '2-digit', month: 'long', year: 'numeric' })}</span>
                </div>
              </div>
            </div>

            <!-- Payment Receipt Acknowledgement Card Box -->
            <div class="receipt-shell">
              <div class="watermark">OFFICIAL</div>
              <div class="receipt-title-box">Payment Receipt Acknowledgement</div>

              <div class="content-row">
                <span class="label">Received With Thanks From:</span>
                <span class="value">${(inv.patientName || 'VALUED PATIENT').toUpperCase()}</span>
              </div>
              <div class="content-row">
                <span class="label">Patient ID:</span>
                <span class="value">${inv.patientIdentifier || inv.ptid || inv.patientId || 'N/A'}</span>
              </div>
              <div class="content-row">
                <span class="label">Ref. No / Referred By:</span>
                <span class="value">${inv.referrerName || inv.referenceNumber || 'N/A'}</span>
              </div>
              <div class="content-row">
                <span class="label">Reference Invoice:</span>
                <span class="value">${inv.displayId}</span>
              </div>
              <div class="content-row">
                <span class="label">Payment Instrument:</span>
                <span class="value">${inv.paymentMethod || 'CASH'} / ID: ${(inv.invoiceId || inv.appointmentId || 'N/A').substring(0, 8).toUpperCase()}</span>
              </div>

              <div class="payment-card">
                <div>
                  <div class="amount-label">Aggregate Amount Received</div>
                  <div style="font-size: 10px; color: #64748b; font-weight: 600;">(In Words: RUPEES ${(inv.totalAmount || 0).toLocaleString()} ONLY)</div>
                </div>
                <div class="amount-value">₹${(inv.totalAmount || 0).toLocaleString()}</div>
              </div>

              <div class="seal">OFFICIAL<br/>COLLECTION<br/>STAMP</div>
              
              <div style="margin-top: 40px; display: flex; justify-content: space-between; align-items: flex-end; position: relative; z-index: 2;">
                 <div style="font-size: 9px; color: #94a3b8; font-weight: 700;">
                   SYSTEM GENERATED RECEIPT<br/>
                   NO PHYSICAL SIGNATURE REQUIRED
                 </div>
                 <div style="text-align: right;">
                   <div style="font-size: 11px; font-weight: 900; color: #1e293b; border-top: 1px solid #1e293b; padding-top: 5px; width: 180px;">AUTHORIZED CASHIER</div>
                 </div>
              </div>
            </div>
            <div style="text-align: center; font-size: 9px; color: #94a3b8; margin-top: 30px; font-weight: 700; letter-spacing: 1px; text-transform: uppercase;">1Rad Flow Powered by NexEagle</div>
          </div>
        </body>
      </html>
    `);
  };

  const handlePrintInstitutional = async (app, type) => {
    try {
      setLoading(true);
      const res = await apiClient.get('/finance/invoices', { 
        params: { appointmentId: app.appointmentId } 
      });
      const inv = res.data[0];
      if (!inv) {
        showNotif('warning', 'NO INVOICE FOUND', 'No financial records were found for this appointment. Please ensure billing has been completed first.');
        return;
      }
      
      if (type === 'A4') handlePrintA4(inv);
      else if (type === 'THERMAL') handlePrintThermal(inv);
      else if (type === 'RECEIPT') handlePrintReceipt(inv);
    } catch (err) {
      console.error('Print protocol failed', err);
      showNotif('error', 'PRINT FAILED', 'Could not retrieve financial data for printing. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ============================================================
  //  STATUS PIPELINE
  // ============================================================

  // ============================================================
  //  MISSION INTEL CARDS
  // ============================================================
  const renderIntelCards = () => {
    return (
      <div className="intel-cards-grid" style={{ gridTemplateColumns: isMobile ? '1fr 1fr' : 'repeat(6, 1fr)' }}>
        <div className="intel-card dark">
          <span className="intel-label">Total Volume</span>
          <div className="intel-value">{stats.total}</div>
          <div className="intel-trend">
            <span style={{ color: '#10b981' }}>↑ {activeRate}% Active</span>
          </div>
        </div>
        
        <div className="intel-card">
          <span className="intel-label">Expected/Arrived</span>
          <div className="intel-value" style={{ color: 'var(--primary-accent)' }}>
            {stats.expected}<span style={{ fontSize: '16px', color: '#cbd5e1', margin: '0 4px' }}>/</span>{stats.arrived}
          </div>
          <div className="intel-trend">
            <span style={{ color: 'var(--text-secondary)' }}>PENDING INTAKE</span>
          </div>
        </div>

        <div className="intel-card">
          <span className="intel-label">In Progress</span>
          <div className="intel-value" style={{ color: '#f59e0b' }}>{stats.scanning}</div>
          <div className="intel-trend">
            <span style={{ color: '#f59e0b' }}>SCANNING/REPORTING</span>
          </div>
        </div>

        <div className="intel-card">
          <span className="intel-label">Finalized Reports</span>
          <div className="intel-value" style={{ color: '#10b981' }}>{stats.finalized}</div>
          <div className="intel-trend">
            <span style={{ color: '#10b981' }}>SIGNED REPORT</span>
          </div>
        </div>

        <div className="intel-card">
          <span className="intel-label">Delivered Reports</span>
          <div className="intel-value" style={{ color: '#0369a1' }}>{stats.delivered}</div>
          <div className="intel-trend">
            <span style={{ color: '#0369a1' }}>HANDED OVER</span>
          </div>
        </div>

        <div className="intel-card">
          <span className="intel-label">Efficiency</span>
          <div className="intel-value" style={{ color: '#8b5cf6' }}>{completionRate}%</div>
          <div className="intel-trend">
            <span style={{ color: '#8b5cf6' }}>THROUGHPUT</span>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================
  //  FILTER CONSOLE - RESPONSIVE
  // ============================================================
  const renderFilterBar = () => (
    <div className="filter-bar-responsive">
      <div className="filter-search-group">
        <input
          type="text"
          placeholder={tr('ab.search')}
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
        />
        {searchQuery && (
          <button onClick={() => setSearchQuery('')} className="filter-reset-btn" style={{ padding: '4px', borderRadius: '50%', width: '24px', height: '24px' }}>✕</button>
        )}
      </div>

      <div className="filter-select-group">
        <select
          className="filter-select"
          value={filters.modality}
          onChange={e => setFilters({...filters, modality: e.target.value})}
        >
          <option value="ALL">All Modalities</option>
          {MODALITIES.map(m => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>

      <div className="filter-select-group">
        <select
          className="filter-select"
          value={filters.doctor}
          onChange={e => setFilters({...filters, doctor: e.target.value})}
        >
          <option value="ALL">All Specialists</option>
          {doctors.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
      </div>

      {(filters.status !== 'ALL' || filters.doctor !== 'ALL' || filters.modality !== 'ALL' || searchQuery) && (
        <button className="filter-reset-btn" onClick={() => {
          setSearchQuery('');
          setFilters({ ...filters, status: 'ALL', doctor: 'ALL', modality: 'ALL' });
        }}>
          Reset
        </button>
      )}
    </div>
  );

  // ============================================================
  //  PAGINATION RENDERER
  // ============================================================
  const renderPagination = () => {
    // A wide window (the PAST archive) loads in the background page by page —
    // say so instead of silently showing a partial list.
    if (listLoadingMore) {
      return (
        <div style={{ textAlign: 'center', margin: '12px 0', width: '100%', fontSize: '11px', fontWeight: 700, color: '#94a3b8' }}>
          Loading more appointments…
        </div>
      );
    }

    if (totalPages <= 1) return null;

    const itemStart = (currentPage - 1) * itemsPerPage + 1;
    const itemEnd = Math.min(currentPage * itemsPerPage, filteredAppointments.length);

    const getPageNumbers = () => {
      if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1);
      const pages = [1];
      if (currentPage > 3) pages.push('...');
      for (let i = Math.max(2, currentPage - 1); i <= Math.min(totalPages - 1, currentPage + 1); i++) {
        pages.push(i);
      }
      if (currentPage < totalPages - 2) pages.push('...');
      pages.push(totalPages);
      return pages;
    };

    return (
      <div className="pagination-container">
        <span className="pagination-info">
          Showing <strong>{itemStart}–{itemEnd}</strong> of <strong>{filteredAppointments.length}</strong> record{filteredAppointments.length !== 1 ? 's' : ''}
        </span>

        <div className="pagination-pages">
          <button
            className="pagination-btn pagination-nav"
            onClick={() => handlePageChange(1)}
            disabled={currentPage === 1}
            title="First page"
          >«</button>

          <button
            className="pagination-btn pagination-nav"
            onClick={() => handlePageChange(Math.max(1, currentPage - 1))}
            disabled={currentPage === 1}
          ><span className="nav-label">Prev</span></button>

          {getPageNumbers().map((page, i) =>
            page === '...'
              ? <span key={`el-${i}`} className="pagination-ellipsis">…</span>
              : <button
                  key={page}
                  className={`pagination-btn${currentPage === page ? ' active' : ''}`}
                  onClick={() => handlePageChange(page)}
                >{page}</button>
          )}

          <button
            className="pagination-btn pagination-nav"
            onClick={() => handlePageChange(Math.min(totalPages, currentPage + 1))}
            disabled={currentPage === totalPages}
          ><span className="nav-label">Next</span></button>

          <button
            className="pagination-btn pagination-nav"
            onClick={() => handlePageChange(totalPages)}
            disabled={currentPage === totalPages}
            title="Last page"
          >»</button>
        </div>
      </div>
    );
  };



  // ============================================================
  //  APPOINTMENT TABLE ROW
  // ============================================================
  // ── Compact list (busy days): one 42px line per visit ────────────────────
  // Token, time, patient, tests, referred by, stage, paid tick, and the same
  // next action / view / edit the full card offers. Click the line to view.
  const renderCompactList = () => {
    const cols = '62px 76px minmax(150px,1.3fr) minmax(150px,1.4fr) minmax(110px,1fr) 128px 52px 168px';
    const head = { fontSize: '10px', fontWeight: 900, color: '#94a3b8', letterSpacing: '1px', textTransform: 'uppercase' };
    return (
      <div style={{ background: 'white', border: '1px solid #e2e8f0', borderRadius: 14, overflow: 'hidden', minWidth: 900 }}>
        <div style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, padding: '9px 14px', background: '#f8fafc', borderBottom: '1px solid #e2e8f0', position: 'sticky', top: 0, zIndex: 1 }}>
          <span style={head}>{tr('ab.col.token')}</span><span style={head}>{tr('ab.col.time')}</span><span style={head}>{tr('ab.col.patient')}</span>
          <span style={head}>{tr('ab.col.tests')}</span><span style={head}>{tr('ab.col.ref')}</span><span style={head}>{tr('ab.col.stage')}</span>
          <span style={head}>{tr('ab.col.paid')}</span><span style={{ ...head, textAlign: 'right' }}>{tr('ab.col.do')}</span>
        </div>
        {paginatedAppointments.map((app, i) => {
          const meta = STATUS_META[app.status] || STATUS_META.unknown;
          const next = getNextAction(app.status);
          const lines = getServiceLines(app);
          const tests = lines.map(l => l.serviceName).filter(Boolean);
          const time = app.dateTime ? new Date(app.dateTime).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }) : '—';
          const tok = app.tokenNo ?? app.dailyTokenNumber;
          const overdue = isOverdue(app.appointmentId);
          const paid = paidApptIds.has(app.appointmentId);
          const cancelled = app.status === 'cancelled';
          const age = [app.patientAge, app.patientGender ? String(app.patientGender).charAt(0).toUpperCase() : ''].filter(Boolean).join('/');
          return (
            <div key={app.appointmentId} role="button" tabIndex={0} onClick={() => setViewAppointment(app)}
              onKeyDown={e => { if (e.key === 'Enter') setViewAppointment(app); }}
              style={{ display: 'grid', gridTemplateColumns: cols, gap: 10, alignItems: 'center', padding: '0 14px', height: 42, cursor: 'pointer',
                borderTop: i ? '1px solid #f1f5f9' : 'none', fontSize: 13.5, color: cancelled ? '#94a3b8' : '#0f172a',
                boxShadow: overdue || app.priority === 'STAT' ? 'inset 3px 0 0 #dc2626' : app.priority === 'URGENT' ? 'inset 3px 0 0 #d97706' : 'none' }}>
              <span style={{ fontWeight: 900, color: '#0f52ba', fontVariantNumeric: 'tabular-nums' }}>{tok != null ? formatToken(tok) : '—'}</span>
              <span style={{ color: '#64748b', fontVariantNumeric: 'tabular-nums' }}>{time}</span>
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', textDecoration: cancelled ? 'line-through' : 'none' }}>
                <b style={{ fontWeight: 800 }}>{app.patientName}</b>{age && <span style={{ color: '#94a3b8' }}> · {age}</span>}
                {app.priority && app.priority !== 'ROUTINE' && <span style={{ marginLeft: 6, fontSize: 10.5, fontWeight: 900, color: app.priority === 'STAT' ? '#dc2626' : '#d97706' }}>{app.priority}</span>}
              </span>
              <span title={tests.join(', ')} style={{ color: '#475569', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {tests.length > 2 ? `${tests[0]} +${tests.length - 1}` : tests.join(', ') || '—'}
              </span>
              <span style={{ color: '#64748b', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{app.referredBy || '—'}</span>
              <span><span style={{ display: 'inline-block', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 11.5, fontWeight: 800,
                padding: '3px 9px', borderRadius: 999, background: meta.bg, color: meta.color }}>{meta.label}</span></span>
              <span title={paid ? tr('ab.paid') : ''} style={{ fontWeight: 900, color: paid ? '#059669' : '#cbd5e1' }}>{paid ? '✓ ₹' : '—'}</span>
              <span style={{ display: 'flex', gap: 6, justifyContent: 'flex-end' }} onClick={e => e.stopPropagation()}>
                {next && !cancelled && (
                  <button type="button" onClick={() => handleAction(app.appointmentId, next.action)}
                    style={{ height: 30, padding: '0 10px', borderRadius: 8, border: 'none', background: next.color, color: 'white', fontSize: 11.5, fontWeight: 900, cursor: 'pointer' }}>{next.label}</button>
                )}
                {!cancelled && (
                  <button type="button" onClick={() => startEditingAppointment(app)} aria-label={tr('ab.edit')}
                    style={{ height: 30, padding: '0 10px', borderRadius: 8, border: '1px solid #e2e8f0', background: 'white', color: '#334155', fontSize: 11.5, fontWeight: 800, cursor: 'pointer' }}>{tr('ab.edit')}</button>
                )}
              </span>
            </div>
          );
        })}
      </div>
    );
  };

  const renderAppointmentRow = (app) => {
    const meta = STATUS_META[app.status] || STATUS_META.unknown;
    const next = getNextAction(app.status);

    // Formatting date
    const appDate = app.dateTime ? new Date(app.dateTime).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '—';
    const appTime = app.dateTime ? `${new Date(app.dateTime).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })} IST` : '';

    // Priority class — drives the row's pulsing left-edge glow via CSS
    // (priority-row-stat / priority-row-urgent in AppointmentBoard.css). The
    // box-shadow paints the 4px accent strip AND the breathing glow, so we
    // skip the inline borderLeft to avoid double-rendering it.
    // Overdue (on-premises > 3h) reuses the same red pulse — they're both
    // "act now" signals; a row that is both STAT and overdue still pulses red,
    // which is the correct visual outcome.
    const overdue = isOverdue(app.appointmentId);
    const priorityRowClass = (overdue || app.priority === 'STAT') ? 'priority-row-stat'
                           : app.priority === 'URGENT'             ? 'priority-row-urgent'
                           : '';

    // Turnaround-time pills.
    const onPremisesElapsed = app.arrivedAt
      ? formatElapsed(app.arrivedAt, app.deliveredAt)
      : null;
    const premisesSev = premisesSeverity(app.arrivedAt, app.deliveredAt);
    const premisesStyle = premisesPillStyle(premisesSev);
    const scanToDelivery = (app.scanStartedAt && app.deliveredAt)
      ? formatElapsed(app.scanStartedAt, app.deliveredAt)
      : null;

    return (
      <div key={app.appointmentId} className={`appointments-table-wrapper ${priorityRowClass}`} style={{
        marginBottom: '10px',
        border: '1px solid #e8eef7',
        borderRadius: '14px',
        overflow: 'hidden',
        background: 'white',
        boxShadow: '0 1px 3px rgba(15, 23, 42, 0.04)',
        minWidth: 0,
        position: 'relative'
      }}>

        <div style={{ padding: '10px 14px 8px', background: 'transparent', position: 'relative', zIndex: 1 }}>
          {/* Header row — visit-level info (patient + meta + status +
              quick actions). All sub-rows below are service-scoped.
              Layout: identity cluster on the left, action cluster on
              the right, with the patient meta line wrapping if the
              container gets narrow. */}
          <div style={{
            display: 'flex', alignItems: 'flex-start', gap: '12px',
          }}>
            {/* Identity cluster — token tile + patient name + meta line. */}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', minWidth: 0, flex: 1 }}>
              <div style={{
                flexShrink: 0,
                minWidth: '44px', height: '34px', padding: '0 8px', borderRadius: '8px',
                background: 'linear-gradient(135deg, #0f52ba 0%, #061a40 100%)', color: '#ffffff',
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontWeight: 950, fontSize: '13px', letterSpacing: '0.5px',
                boxShadow: '0 4px 10px rgba(15, 82, 186, 0.25)',
              }}>
                {app.tokenNo != null ? formatToken(app.tokenNo) : '—'}
              </div>
              <div style={{ minWidth: 0, flex: 1 }}>
                {/* Top line — patient name + gender/age + priority +
                    a compact "services gist" so the receptionist can
                    read the visit's scan plan without dropping their
                    eye to the ledger below. The gist is just the
                    distinct modality codes (X-RAY · CT · USG) with a
                    "+N" overflow chip when there are more than 3. The
                    full breakdown still lives in the ledger sub-rows. */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                  <span style={{ fontWeight: 900, color: '#0f172a', fontSize: '13px', letterSpacing: '-0.2px' }}>
                    {app.patientName.toUpperCase()}
                  </span>
                  <span style={{ fontSize: '9px', fontWeight: 900, color: '#475569', background: '#f1f5f9', padding: '1px 5px', borderRadius: '4px', textTransform: 'uppercase' }}>
                    {app.patientGender || 'U'} · {formatPatientAge(app.patientAge)}
                  </span>
                  {[app.village, app.block, app.district].filter(Boolean).length > 0 && (
                    <span title={[app.address, app.village, app.block, app.district].filter(Boolean).join(', ')} style={{ fontSize: '9px', fontWeight: 700, color: '#64748b', display: 'flex', alignItems: 'center', gap: '3px', background: '#f8fafc', padding: '1px 5px', borderRadius: '4px' }}>
                      📍 {[app.village, app.block, app.district].filter(Boolean).join(', ')}
                    </span>
                  )}
                  {paidApptIds.has(app.appointmentId || app.id) && (
                    <span title="Payment received" style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '8.5px', fontWeight: 950, letterSpacing: '0.3px', padding: '1px 7px', borderRadius: '999px', color: '#15803d', background: '#dcfce7', border: '1px solid #86efac', whiteSpace: 'nowrap' }}>
                      ✓ PAID
                    </span>
                  )}
                  {String(app.status || '').toUpperCase() === 'DELIVERED' && (
                    <span title="Report Delivered to Patient" style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '9px', fontWeight: 900, letterSpacing: '0.5px', padding: '2px 8px', borderRadius: '999px', color: '#fff', background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)', boxShadow: '0 2px 4px rgba(168, 85, 247, 0.3)', whiteSpace: 'nowrap' }}>
                      ✨ Report Delivered to Patient
                    </span>
                  )}
                  {(() => {
                    const ap = approvalForAppointment(approvalMap, app.appointmentId || app.id);
                    const b = ap && approvalBadge(ap.status);
                    if (!ap || !b) return null;
                    return (
                      <span title={`${b.label}${ap.reason ? ` — ${ap.reason}` : ''}`} style={{ fontSize: '8.5px', fontWeight: 950, letterSpacing: '0.3px', padding: '1px 7px', borderRadius: '999px', color: b.color, background: b.bg, border: `1px solid ${b.bd}`, whiteSpace: 'nowrap' }}>
                        {b.icon} {b.short}
                      </span>
                    );
                  })()}
                  {app.priority && app.priority !== 'ROUTINE' && (
                    <span
                      className={app.priority === 'STAT' ? 'priority-chip-stat' : 'priority-chip-urgent'}
                      style={{
                        fontSize: '8.5px', fontWeight: 950, letterSpacing: '0.5px',
                        padding: '1px 6px', borderRadius: '999px',
                        color: app.priority === 'STAT' ? '#dc2626' : '#d97706',
                        background: app.priority === 'STAT' ? '#fee2e2' : '#fef3c7',
                        border: `1px solid ${app.priority === 'STAT' ? '#fecaca' : '#fde68a'}`,
                      }}
                    >{app.priority}</span>
                  )}
                  {(() => {
                    // Show service NAMES instead of modality codes —
                    // the receptionist sees exactly what was booked at
                    // a glance ("Chest X-Ray PA · CT Head"). Names are
                    // truncated to keep each chip compact; the ledger
                    // below carries the full names + prices + actions.
                    const lines = getServiceLines(app);
                    if (!lines || lines.length === 0) return null;
                    const shown = lines.slice(0, 2);
                    const extra = lines.length - shown.length;
                    return (
                      <span style={{
                        display: 'inline-flex', alignItems: 'center', gap: '3px',
                        marginLeft: '2px',
                        minWidth: 0, // allow chip text to truncate
                        maxWidth: '100%',
                      }}>
                        {shown.map((line, idx) => (
                          <span
                            key={line.id || `gist-${idx}`}
                            title={line.serviceName || line.modality || ''}
                            style={{
                              fontSize: '9px', fontWeight: 800, letterSpacing: '0.2px',
                              color: '#0f52ba', background: '#eff6ff',
                              padding: '1px 7px', borderRadius: '4px',
                              border: '1px solid #dbeafe',
                              whiteSpace: 'nowrap',
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              maxWidth: '160px',
                            }}
                          >{line.serviceName || line.modality || '-'}</span>
                        ))}
                        {extra > 0 && (
                          <span
                            title={`${extra} more service${extra === 1 ? '' : 's'} — see ledger below`}
                            style={{
                              fontSize: '8.5px', fontWeight: 950, letterSpacing: '0.3px',
                              color: '#0f52ba', background: '#dbeafe',
                              padding: '1px 6px', borderRadius: '999px',
                              flexShrink: 0,
                            }}
                          >+{extra}</span>
                        )}
                      </span>
                    );
                  })()}
                </div>
                {/* Meta line — #PID · date · time · doctor chip · ref chip · ⏱ TAT.
                    Doctor & referrer get proper coloured chips so they
                    stand out from the muted dot-separated meta —
                    operators glance at this row to know "who's seeing
                    this and who sent them" without hunting through
                    grey text. */}
                <div style={{
                  marginTop: '3px',
                  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px',
                  fontSize: '10px', fontWeight: 700, color: '#64748b',
                }}>
                  <span style={{ fontFamily: 'monospace', fontWeight: 800, color: '#475569' }}>
                    #{app.ptid || app.patientIdentifier || app.id?.substring(0,8) || '—'}
                  </span>
                  <span style={{ opacity: 0.4 }}>·</span>
                  <span>{appDate}</span>
                  <span style={{ opacity: 0.4 }}>·</span>
                  <span>{appTime}</span>
                  {/* Assigned doctor — emphasised chip. Unassigned
                      states still show but in a muted amber so it
                      flags "no one owns this yet". */}
                  <span
                    title={app.doctor ? `Assigned to ${app.doctor}` : 'No specialist assigned'}
                    style={{
                      display: 'inline-flex', alignItems: 'center', gap: '4px',
                      fontSize: '10.5px', fontWeight: 900, letterSpacing: '0.2px',
                      color: app.doctor ? '#0c4a6e' : '#9a3412',
                      background: app.doctor ? '#e0f2fe' : '#fef3c7',
                      border: `1px solid ${app.doctor ? '#bae6fd' : '#fde68a'}`,
                      padding: '2px 9px', borderRadius: '999px',
                    }}
                  >
                    <span aria-hidden="true" style={{ fontSize: '11px' }}>🩺</span>
                    {app.doctor || 'Unassigned'}
                  </span>
                  {app.referredBy && (
                    <span
                      title={`Referred by ${app.referredBy}${app.supportedByDoctor ? ` (Supported by Dr. ${app.supportedByDoctor})` : ''}`}
                      style={{
                        display: 'inline-flex', alignItems: 'center', gap: '4px',
                        fontSize: '10.5px', fontWeight: 900, letterSpacing: '0.2px',
                        color: '#5b21b6', background: '#ede9fe',
                        border: '1px solid #ddd6fe',
                        padding: '2px 9px', borderRadius: '999px',
                      }}
                    >
                      <span aria-hidden="true" style={{ fontSize: '11px' }}>↗</span>
                      Ref: {app.referredBy}
                      {app.supportedByDoctor && (
                        <span style={{ opacity: 0.8, fontWeight: 700, fontSize: '9px', marginLeft: '2px' }}>
                          (Dr. {app.supportedByDoctor})
                        </span>
                      )}
                    </span>
                  )}
                  {onPremisesElapsed && (
                    <>
                      <span style={{ opacity: 0.4 }}>·</span>
                      <span title={app.deliveredAt ? 'Total time on premises' : 'On premises (live)'} style={{
                        color: premisesStyle.color, background: premisesStyle.bg,
                        border: `1px solid ${premisesStyle.border}`,
                        padding: '1px 6px', borderRadius: '999px',
                        fontWeight: 900, fontSize: '9px',
                        display: 'inline-flex', alignItems: 'center', gap: '3px',
                      }}>
                        <span style={{ fontSize: '9px' }}>⏱</span>{onPremisesElapsed}
                      </span>
                    </>
                  )}
                  {scanToDelivery && (
                    <span title="Scan start → delivered" style={{
                      color: '#0369a1', background: '#e0f2fe',
                      border: '1px solid #bae6fd',
                      padding: '1px 6px', borderRadius: '999px',
                      fontWeight: 900, fontSize: '9px',
                      display: 'inline-flex', alignItems: 'center', gap: '3px',
                    }}>
                      <span style={{ fontSize: '9px' }}>📋</span>{scanToDelivery}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Action cluster — sits on the right of the header row.
                Holds the status pill, the optional next-action button
                (Mark Arrived / Mark Scanning / etc), and the three
                quick action icons (Print Token, Edit, Cancel). */}
            <div
              style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}
              onClick={e => e.stopPropagation()}
            >
              <div style={{
                backgroundColor: meta.bg,
                color: meta.color,
                padding: '3px 8px',
                whiteSpace: 'nowrap',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '4px',
                border: `1px solid ${meta.color}20`,
                borderRadius: '6px',
              }}>
                <span style={{ fontSize: '11px', lineHeight: '1' }}>{meta.icon}</span>
                <span style={{ lineHeight: '1', fontWeight: 800, fontSize: '8.5px' }}>{meta.label}</span>
              </div>
              {next && (
                <button
                  onClick={() => handleAction(app.appointmentId || app.id, next.action)}
                  style={{
                    padding: '6px 12px', borderRadius: '6px',
                    background: next.color, color: 'white',
                    border: 'none', cursor: 'pointer',
                    fontSize: '9px', fontWeight: 950,
                    boxShadow: `0 4px 10px ${next.color}33`,
                    whiteSpace: 'nowrap',
                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                    gap: '4px',
                  }}
                >
                  <span>{next.icon}</span><span>{next.label}</span>
                </button>
              )}
              <button
                onClick={() => setViewAppointment(app)}
                style={{ width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', background: 'white', border: '1px solid #e2e8f0', cursor: 'pointer', fontSize: '12px' }}
                title="View details"
              >👁️</button>
              <button
                onClick={() => handlePrintToken(app)}
                style={{ width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', background: 'white', border: '1px solid #e2e8f0', cursor: 'pointer', fontSize: '12px' }}
                title="Print Token"
              >🖨️</button>
              {/* A cancelled visit can't be edited; a delivered one can't be cancelled (the API refuses both). */}
              {String(app.status || '').toUpperCase() !== 'CANCELLED' && (
              <button
                onClick={() => startEditingAppointment(app)}
                style={{ width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', background: 'white', border: '1px solid #e2e8f0', cursor: 'pointer', fontSize: '12px' }}
                title="Edit"
              >✏️</button>
              )}
              {!['CANCELLED', 'DELIVERED', 'REPORTED', 'REPORTING'].includes(String(app.status || '').toUpperCase()) && (
              <button
                onClick={() => setCancelConfirmModal({ isOpen: true, appointmentId: app.appointmentId || app.id, patientName: app.patientName })}
                style={{ width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', background: '#fff1f2', border: '1px solid #fecdd3', cursor: 'pointer', color: '#e11d48', fontSize: '12px' }}
                title="Cancel"
              >✕</button>
              )}
              {app.referredBy && String(app.referredBy).trim() && (
                <button
                  onClick={() => openChangeRef(app)}
                  style={{ width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: '6px', background: '#eff6ff', border: '1px solid #bfdbfe', cursor: 'pointer', color: '#1d4ed8', fontSize: '12px' }}
                  title="Change referred by"
                >↪</button>
              )}
            </div>
          </div>

          {/* Service ledger — Stripe-invoice style sub-rows. One
              properly-aligned line per service: modality chip · service
              name · price · status pill · per-line Print button. A
              TOTAL row anchors the bill at the bottom for multi-service
              visits. Single-service visits show one sub-row and skip
              the total (the row itself shows the only price). */}
          {(() => {
            const lines = getServiceLines(app);
            if (lines.length === 0) return null;

            const accentFor = (m) => {
              const k = String(m || '').toUpperCase();
              return ({
                'X-RAY': '#10b981', CT: '#3b82f6', MRI: '#8b5cf6',
                ULTRASOUND: '#06b6d4', USG: '#06b6d4',
                MAMMOGRAPHY: '#ec4899', MG: '#ec4899',
                DEXA: '#f59e0b', PET: '#f97316', NUCLEAR: '#84cc16',
              }[k] || '#64748b');
            };
            const stepRank = (status) => {
              const s = String(status || '').toUpperCase();
              if (s === 'DELIVERED') return 4;
              if (s === 'REPORTED')  return 3;
              if (s === 'SCANNED')   return 2;
              return 1;
            };
            const stepPill = (status) => {
              const s = String(status || '').toUpperCase();
              if (s === 'DELIVERED')   return { label: 'Delivered',   color: '#047857', bg: '#d1fae5', border: '#a7f3d0' };
              if (s === 'REPORTED')    return { label: 'Reported',    color: '#1d4ed8', bg: '#dbeafe', border: '#bfdbfe' };
              if (s === 'SCANNED')     return { label: 'Scanned',     color: '#9a3412', bg: '#ffedd5', border: '#fed7aa' };
              if (s === 'IN_MID')      return { label: 'Half Way',    color: '#b45309', bg: '#fef3c7', border: '#fcd34d' };
              if (s === 'IN_PROGRESS') return { label: 'In Progress', color: '#a16207', bg: '#fef9c3', border: '#fde68a' };
              if (s === 'CANCELLED')   return { label: 'Cancelled',   color: '#9f1239', bg: '#ffe4e6', border: '#fecdd3' };
              return                         { label: 'Not Started',  color: '#475569', bg: '#f1f5f9', border: '#e2e8f0' };
            };
            const apptKey  = app.appointmentId || app.id;
            const expanded = expandedLedgers.has(apptKey);

            // Tiny one-line summary for the collapsed state. Counts
            // services by stage so the front desk knows at a glance
            // whether anything still needs work, even without unfurling.
            const summary = { notStarted: 0, scanned: 0, reported: 0, delivered: 0, cancelled: 0 };
            for (const l of lines) {
              const s = String(l.status || 'NOT_STARTED').toUpperCase();
              if (s === 'DELIVERED')   summary.delivered++;
              else if (s === 'REPORTED')  summary.reported++;
              else if (s === 'SCANNED')   summary.scanned++;
              else if (s === 'CANCELLED') summary.cancelled++;
              else                        summary.notStarted++;
            }
            const summaryChips = [
              summary.notStarted && { label: `${summary.notStarted} pending`,   bg: '#f1f5f9', color: '#475569', border: '#e2e8f0' },
              summary.scanned    && { label: `${summary.scanned} scanned`,      bg: '#ffedd5', color: '#9a3412', border: '#fed7aa' },
              summary.reported   && { label: `${summary.reported} reported`,    bg: '#dbeafe', color: '#1d4ed8', border: '#bfdbfe' },
              summary.delivered  && { label: `${summary.delivered} delivered`,  bg: '#d1fae5', color: '#047857', border: '#a7f3d0' },
              summary.cancelled  && { label: `${summary.cancelled} cancelled`,  bg: '#ffe4e6', color: '#9f1239', border: '#fecdd3' },
            ].filter(Boolean);

            return (
              <div style={{
                marginTop: '8px',
                paddingTop: '8px',
                borderTop: '1px solid #f1f5f9',
                display: 'flex', flexDirection: 'column', gap: '6px',
              }}>
                {/* Toggle strip — collapsed by default. Shows a per-
                    stage chip summary on the left + a chevron button
                    on the right that flips the full ledger open.
                    Stops the row click handler so opening the ledger
                    doesn't also fire whatever the parent row click
                    does (Edit drawer, etc.). */}
                <div
                  role="button"
                  tabIndex={0}
                  onClick={(e) => { e.stopPropagation(); toggleLedger(apptKey); }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); toggleLedger(apptKey); }
                  }}
                  aria-expanded={expanded}
                  aria-label={expanded ? 'Hide services' : `View all ${lines.length} services`}
                  style={{
                    display: 'flex', alignItems: 'center', gap: '8px',
                    padding: '6px 10px',
                    borderRadius: '8px',
                    background: expanded ? 'rgba(15, 82, 186, 0.05)' : '#f8fafc',
                    border: `1px solid ${expanded ? 'rgba(15, 82, 186, 0.18)' : '#eef2f6'}`,
                    cursor: 'pointer',
                    transition: 'background 0.12s, border-color 0.12s',
                  }}
                  onMouseEnter={(e) => { if (!expanded) e.currentTarget.style.background = '#f1f5f9'; }}
                  onMouseLeave={(e) => { if (!expanded) e.currentTarget.style.background = '#f8fafc'; }}
                >
                  <span style={{
                    fontSize: '9px', fontWeight: 950, letterSpacing: '0.5px',
                    color: '#0f172a', textTransform: 'uppercase', whiteSpace: 'nowrap',
                  }}>
                    {lines.length} {lines.length === 1 ? 'service' : 'services'}
                  </span>
                  <div style={{
                    flex: 1, minWidth: 0,
                    display: 'flex', alignItems: 'center', gap: '4px',
                    flexWrap: 'wrap',
                  }}>
                    {summaryChips.map((c, i) => (
                      <span key={i} style={{
                        fontSize: '8.5px', fontWeight: 800, letterSpacing: '0.3px',
                        color: c.color, background: c.bg,
                        padding: '2px 7px', borderRadius: '999px',
                        border: `1px solid ${c.border}`,
                        textTransform: 'uppercase',
                      }}>{c.label}</span>
                    ))}
                  </div>
                  <span style={{
                    fontSize: '9px', fontWeight: 900, letterSpacing: '0.5px',
                    color: '#0f52ba', textTransform: 'uppercase', whiteSpace: 'nowrap',
                    display: 'inline-flex', alignItems: 'center', gap: '4px',
                  }}>
                    {expanded ? 'Hide' : 'View all'}
                    <span aria-hidden="true" style={{
                      display: 'inline-block',
                      transform: expanded ? 'rotate(180deg)' : 'rotate(0deg)',
                      transition: 'transform 0.18s',
                      fontSize: '11px', lineHeight: 1,
                    }}>▾</span>
                  </span>
                </div>

                {expanded && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                {/* Tiny in-card column headers — match the sub-row
                    grid columns so service / amount / status / print
                    all read like a proper table. Very subtle so they
                    orient without competing with the data. */}
                <div style={{
                  display: 'grid',
                  gridTemplateColumns: '4px 96px minmax(160px, 1fr) 130px 250px',
                  gap: '8px',
                  alignItems: 'center',
                  padding: '0 4px 4px 6px',
                  fontSize: '8px', fontWeight: 900, letterSpacing: '0.8px',
                  color: '#94a3b8', textTransform: 'uppercase',
                }}>
                  <span />
                  <span style={{ textAlign: 'center' }}>Modality</span>
                  <span>Service</span>
                  <span>Status</span>
                  <span style={{ textAlign: 'center' }}>Print · hand over</span>
                </div>
                {lines.map((line, idx) => {
                  const accent   = accentFor(line.modality);
                  const step     = stepRank(line.status);
                  const pill     = stepPill(line.status);
                  const canPrint = step >= 3;
                  return (
                    <div
                      key={line.id || `lrow-${idx}`}
                      style={{
                        display: 'grid',
                        // Sub-row grid — consistent columns across the
                        // visit's services so the eye can scan straight
                        // down: modality · name · price · status · print.
                        gridTemplateColumns: '4px 96px minmax(160px, 1fr) 130px 250px',
                        gap: '8px',
                        alignItems: 'center',
                        padding: '5px 4px 5px 6px',
                        borderRadius: '8px',
                        transition: 'background 0.12s',
                      }}
                      onMouseEnter={(e) => { e.currentTarget.style.background = '#f8fbff'; }}
                      onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
                    >
                      {/* Modality accent stripe — colour-codes the row. */}
                      <span aria-hidden="true" style={{
                        width: '3px', height: '18px', borderRadius: '3px',
                        background: accent,
                      }} />
                      <span style={{
                        fontSize: '9px', fontWeight: 950, letterSpacing: '0.4px',
                        color: '#0f52ba', background: '#eff6ff',
                        padding: '2px 6px', borderRadius: '5px',
                        border: '1px solid #dbeafe',
                        textAlign: 'center',
                      }}>{line.modality || 'OT'}</span>
                      <span style={{
                        fontSize: '11px', fontWeight: 700, color: '#1e293b',
                        whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
                      }} title={line.serviceName}>
                        {line.serviceName || '-'}
                      </span>
                      {/* Status + TAT pills share one cell so the
                          eye reads them as a unit ("Scanned · 1h 20m"
                          tells the whole story for the row). The TAT
                          pill colour shifts amber/red on SLA breach. */}
                      {(() => {
                        const elapsedMin = getStageElapsedMinutes(line, app, nowMs);
                        const slaBucket  = getStageSlaBucket(line, elapsedMin);
                        const tatStyle = (
                          slaBucket === 'breach' ? { color: '#9f1239', bg: '#ffe4e6', border: '#fecdd3' } :
                          slaBucket === 'warn'   ? { color: '#9a3412', bg: '#ffedd5', border: '#fed7aa' } :
                                                   { color: '#475569', bg: '#f1f5f9', border: '#e2e8f0' }
                        );
                        const tatLabel = elapsedMin == null ? '' : formatStageElapsed(elapsedMin);
                        return (
                          <span style={{
                            display: 'inline-flex', alignItems: 'center', gap: '4px',
                            flexWrap: 'wrap',
                          }}>
                            <span style={{
                              fontSize: '8.5px', fontWeight: 900, letterSpacing: '0.3px',
                              color: pill.color, background: pill.bg,
                              padding: '2px 7px', borderRadius: '999px',
                              border: `1px solid ${pill.border}`,
                              textTransform: 'uppercase',
                            }}>{pill.label}</span>
                            {tatLabel && (
                              <span title={`In ${pill.label.toLowerCase()} stage for ${tatLabel}`} style={{
                                fontSize: '8.5px', fontWeight: 800, letterSpacing: '0.3px',
                                color: tatStyle.color, background: tatStyle.bg,
                                padding: '2px 6px', borderRadius: '999px',
                                border: `1px solid ${tatStyle.border}`,
                                fontVariantNumeric: 'tabular-nums',
                              }}>⏱ {tatLabel}</span>
                            )}
                          </span>
                        );
                      })()}
                      <span style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                      <button
                        type="button"
                        disabled={!canPrint}
                        onClick={(e) => { e.stopPropagation(); if (canPrint) handlePreviewPrint(app, line.id); }}
                        aria-label={`Print prescription for ${line.serviceName || line.modality}`}
                        title={canPrint ? 'Print prescription for this service' : 'Available once the report is finalised'}
                        style={{
                          justifySelf: 'stretch',
                          padding: '5px 10px',
                          borderRadius: '7px',
                          border: 'none',
                          background: canPrint ? 'linear-gradient(135deg, #0f52ba 0%, #1e3a8a 100%)' : '#f1f5f9',
                          color: canPrint ? 'white' : '#94a3b8',
                          cursor: canPrint ? 'pointer' : 'not-allowed',
                          fontSize: '9px', fontWeight: 900, letterSpacing: '0.3px',
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px',
                          boxShadow: canPrint ? '0 2px 6px -2px rgba(15, 82, 186, 0.55)' : 'none',
                          fontFamily: 'inherit',
                          textTransform: 'uppercase',
                          transition: 'transform 0.12s ease',
                          whiteSpace: 'nowrap',
                        }}
                        onMouseEnter={(e) => { if (canPrint) e.currentTarget.style.transform = 'translateY(-1px)'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.transform = 'translateY(0)'; }}
                      >
                        {/* Heroicons-style outline printer, inline SVG so
                            no icon library dependency. currentColor lets
                            it switch between white (enabled) and slate
                            (disabled) without two assets. */}
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                          <polyline points="6 9 6 2 18 2 18 9" />
                          <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2" />
                          <rect x="6" y="14" width="12" height="8" rx="1" />
                        </svg>
                        Print Prescription
                      </button>
                      {/* Hand over THIS study's report — a finished CT no longer
                          waits for the USG on the same visit. The visit itself
                          becomes Delivered once every study is handed over. */}
                      {step === 3 && line.id && (
                        <button
                          type="button"
                          onClick={(e) => { e.stopPropagation(); handleDeliverService(app, line); }}
                          title="Mark this study's report as handed to the patient"
                          style={{
                            padding: '5px 9px', borderRadius: '7px', border: '1px solid #0369a1',
                            background: 'white', color: '#0369a1', cursor: 'pointer',
                            fontSize: '9px', fontWeight: 900, letterSpacing: '0.3px', textTransform: 'uppercase',
                            whiteSpace: 'nowrap', fontFamily: 'inherit',
                          }}
                        >📬 Hand over</button>
                      )}
                      </span>
                    </div>
                  );
                })}

                {/* Total row removed at user request — per-service
                    amounts line up in the price column already, and the
                    booking-step briefing + the token slip both still
                    show the visit-level total. */}
                </div>
                )}
              </div>
            );
          })()}
        </div>

      </div>
    );
  };

  // ============================================================
  //  PREMIUM ANDROID NATIVE ACTIVITY - MOBILE BOOKING FLOW
  // ============================================================
  const renderMobileAndroidBooking = () => {
    const isStep1 = bookingStep === 1;
    const isStep2 = bookingStep === 2;
    const modEmojis = { 'ULTRASOUND': '🔊', 'X-RAY': '☢️', 'CT': '🍩', 'MRI': '🧲', 'DEXA': '🦴', 'ANGIOGRAPHY': '🫀', 'MAMMOGRAPHY': '🎀', 'PET-CT': '🔬', 'NUCLEAR MEDICINE': '⚛️', 'FLUOROSCOPY': '🖥️' };
    const quickAges = [
      { label: '👶 15D', val: '15', unit: 'D' }, { label: '👶 6M', val: '6', unit: 'M' }, { label: '🧒 5Y', val: '5', unit: 'Y' },
      { label: '👨 20Y', val: '20', unit: 'Y' }, { label: '👨 25Y', val: '25', unit: 'Y' }, { label: '👨 30Y', val: '30', unit: 'Y' },
      { label: '👨 35Y', val: '35', unit: 'Y' }, { label: '👨 40Y', val: '40', unit: 'Y' }, { label: '👨 50Y', val: '50', unit: 'Y' },
      { label: '🧓 60Y', val: '60', unit: 'Y' }, { label: '🧓 70Y', val: '70', unit: 'Y' }
    ];
    const quickRefs = (referrers || []).slice(0, 5);
    const fromHist = mostUsedByModality[newBooking.modality] || [];
    const fromReg = serviceRegistry.filter(s => s.modality === newBooking.modality).map(s => s.serviceName);
    const quickProcedures = [...new Set([...fromHist, ...fromReg])].filter(Boolean).slice(0, 6);

    return (
      <div className="android-booking-activity">
        {/* Top App Bar */}
        <div className="android-booking-topbar">
          <button
            type="button"
            className="android-booking-back-btn"
            onClick={() => { setIsBookingOpen(false); resetBooking(); }}
            title="Close"
          >✕</button>
          <div className="android-booking-title-area">
            <div className="android-booking-title">New Appointment</div>
            <div className="android-booking-subtitle">
              Step {bookingStep} of 2 • {isStep1 ? 'Patient Profile' : 'Study & Price'}
            </div>
          </div>
          <span className={`android-sync-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? '🟢 LIVE' : '📴 OFFLINE'}
          </span>
        </div>

        {/* Scrollable Content Body */}
        <div className="android-booking-body">
          {isStep1 && (
            <>
              {/* Card 1: Identity & Duplicate Matching */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">👤 PATIENT IDENTITY</span>
                </div>
                <div className="android-form-group">
                  <label className="android-label">
                    <span>FULL NAME <span style={{ color: '#e74c3c' }}>*</span></span>
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Michael Thorne"
                    className={`android-input ${showBookingValidation && !newPatient.name.trim() ? 'android-input-error' : ''}`}
                    value={newPatient.name}
                    onChange={e => {
                      setNewPatient({ ...newPatient, name: e.target.value });
                      setNewBooking({ ...newBooking, patientId: '' });
                    }}
                  />
                </div>

                {/* Android Native Duplicate Alert */}
                {!dupDismissed && !newBooking.patientId && patientDuplicates.length > 0 && (
                  <div className="android-duplicate-card">
                    <div className="android-duplicate-header">
                      <span className="android-duplicate-title">
                        ⚠ POSSIBLE EXISTING PATIENT{patientDuplicates.length > 1 ? 'S' : ''} FOUND
                      </span>
                      <button
                        type="button"
                        onClick={() => setDupDismissed(true)}
                        style={{ background: 'none', border: 'none', color: '#92400e', fontSize: '12px', fontWeight: 900, cursor: 'pointer' }}
                      >✕</button>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {patientDuplicates.map((d, i) => {
                        const p = d.patient;
                        return (
                          <div key={p.id || i} className="android-duplicate-item">
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: '13px', fontWeight: 950, color: '#0f172a' }}>{(p.fullName || p.name || '').toUpperCase()}</div>
                              <div style={{ fontSize: '11px', color: '#64748b', fontWeight: 700, marginTop: '2px' }}>
                                {[p.mobile, formatPatientAge ? formatPatientAge(p.age) : p.age, p.gender].filter(Boolean).join(' • ')}
                              </div>
                            </div>
                            <button
                              type="button"
                              className="android-dup-btn"
                              onClick={() => {
                                const { value: ageVal, unit: ageUnitVal } = parsePatientAge(p.age);
                                setNewBooking(prev => ({ ...prev, patientId: p.id || p.patientId }));
                                setNewPatient({
                                  name: p.fullName || p.name || '',
                                  mobile: p.mobile || '',
                                  age: ageVal,
                                  ageUnit: ageUnitVal,
                                  gender: p.gender || 'Female',
                                  village: p.village || '',
                                  block: p.block || '',
                                  district: p.district || '',
                                  address: p.address || '',
                                  referredBy: p.referredBy || '',
                                  sourceOfInfo: p.sourceOfInfo || '',
                                  referrerId: p.referrerId || null,
                                  referrerContact: '', referrerAddress: '',
                                });
                                setPatientDuplicates([]);
                              }}
                            >SELECT (1-CLICK)</button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>

              {/* Card 2: ⚡ 1-Click Quick Age & Gender */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">⚡ 1-CLICK AGE & GENDER</span>
                </div>

                {/* 1. Age Presets Tray */}
                <div className="android-form-group">
                  <label className="android-label">
                    <span>QUICK AGE PRESETS <span style={{ color: '#e74c3c' }}>*</span></span>
                    <span className="android-label-hint">1-Tap Auto Fill</span>
                  </label>
                  <div className="android-quick-tray">
                    {quickAges.map(qa => {
                      const sel = newPatient.age === qa.val && newPatient.ageUnit === qa.unit;
                      return (
                        <button
                          key={qa.label}
                          type="button"
                          className={`android-quick-chip ${sel ? 'selected' : ''}`}
                          onClick={() => setNewPatient({ ...newPatient, age: qa.val, ageUnit: qa.unit })}
                        >{qa.label}</button>
                      );
                    })}
                  </div>
                </div>

                {/* 2. DEDICATED FULL ROW FOR AGE */}
                <div className="android-form-group" style={{ marginTop: '6px' }}>
                  <label className="android-label">
                    <span>CUSTOM AGE <span style={{ color: '#e74c3c' }}>*</span></span>
                    <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Enter number & unit</span>
                  </label>
                  <div style={{ 
                    display: 'flex', 
                    alignItems: 'stretch',
                    border: showBookingValidation && !newPatient.age.trim() ? '1.5px solid #e74c3c' : '1.5px solid #cbd5e1', 
                    borderRadius: '14px', 
                    overflow: 'hidden', 
                    background: '#f8fafc',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.02)'
                  }}>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="e.g. 25"
                      className="android-input"
                      style={{ 
                        border: 'none', 
                        background: 'transparent', 
                        flex: 1, 
                        minWidth: 0, 
                        padding: '12px 16px', 
                        fontSize: '15px', 
                        fontWeight: 800,
                        color: '#0f172a'
                      }}
                      value={newPatient.age}
                      onChange={e => setNewPatient({ ...newPatient, age: e.target.value.replace(/[^0-9.]/g, '') })}
                    />
                    <div style={{ display: 'flex', borderLeft: '1.5px solid #cbd5e1', background: '#f1f5f9' }}>
                      {[{ u: 'Y', label: 'Years' }, { u: 'M', label: 'Months' }, { u: 'D', label: 'Days' }].map(({ u, label }) => {
                        const active = newPatient.ageUnit === u;
                        return (
                          <button
                            key={u}
                            type="button"
                            onClick={() => setNewPatient({ ...newPatient, ageUnit: u })}
                            style={{ 
                              padding: '0 16px', 
                              background: active ? '#0f52ba' : 'transparent', 
                              color: active ? 'white' : '#475569', 
                              border: 'none', 
                              fontWeight: 900, 
                              fontSize: '13px',
                              cursor: 'pointer',
                              transition: 'all 0.15s ease',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center'
                            }}
                          >{u}</button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* 3. DEDICATED FULL ROW FOR SEX / GENDER */}
                <div className="android-form-group" style={{ marginTop: '10px' }}>
                  <label className="android-label">
                    <span>PATIENT SEX / GENDER</span>
                    <span style={{ fontSize: '11px', color: '#0f52ba', fontWeight: 700 }}>{newPatient.gender || 'Female'}</span>
                  </label>
                  <div className="android-segmented-control" style={{ padding: '6px', borderRadius: '16px', background: '#f1f5f9' }}>
                    {[{ v: 'Female', l: '👩 Female' }, { v: 'Male', l: '👨 Male' }, { v: 'Other', l: '⚪ Other' }].map(g => (
                      <button
                        key={g.v}
                        type="button"
                        className={`android-segmented-btn ${newPatient.gender === g.v ? 'active' : ''}`}
                        style={{ padding: '12px 8px', fontSize: '14px', borderRadius: '12px', fontWeight: 850 }}
                        onClick={() => setNewPatient({ ...newPatient, gender: g.v })}
                      >{g.l}</button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Card 3: Contact & Info Source */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">📞 CONTACT & DISCOVERY</span>
                </div>
                <div className="android-form-group">
                  <label className="android-label">
                    <span>MOBILE NUMBER</span>
                    <span style={{ fontSize: '10px', color: '#94a3b8' }}>Optional</span>
                  </label>
                  <input
                    type="tel"
                    inputMode="numeric"
                    placeholder="10-digit mobile number"
                    className="android-input"
                    value={newPatient.mobile}
                    onChange={e => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setNewPatient({ ...newPatient, mobile: val });
                      setNewBooking({ ...newBooking, patientId: '' });
                    }}
                  />
                  {newPatient.mobile.length > 0 && newPatient.mobile.length < 10 && (
                    <span style={{ fontSize: '10px', color: '#e74c3c', fontWeight: 700 }}>Exactly 10 digits required</span>
                  )}
                </div>

                <div className="android-form-group" style={{ marginTop: '8px' }}>
                  <label className="android-label">
                    <span>SOURCE OF INFORMATION</span>
                    <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Choose one</span>
                  </label>
                  <PatientSourceSelect variant="android" value={newPatient.sourceOfInfo || ''} onChange={v => setNewPatient({ ...newPatient, sourceOfInfo: v })} />
                </div>
              </div>

              {/* Card 4: Location Details */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">📍 LOCATION</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div className="android-form-group">
                    <label className="android-label">VILLAGE / TOWN</label>
                    <input type="text" placeholder="Village / Town" className="android-input" value={newPatient.village} onChange={e => setNewPatient({ ...newPatient, village: e.target.value })} />
                  </div>
                  <div className="android-form-group">
                    <label className="android-label">DISTRICT</label>
                    <input type="text" placeholder="District" className="android-input" value={newPatient.district} onChange={e => setNewPatient({ ...newPatient, district: e.target.value })} />
                  </div>
                </div>
                <div className="android-form-group" style={{ marginTop: '4px' }}>
                  <label className="android-label">FULL ADDRESS</label>
                  <input type="text" placeholder="Street, Landmark..." className="android-input" value={newPatient.address} onChange={e => setNewPatient({ ...newPatient, address: e.target.value })} />
                </div>
              </div>

              {/* Card 5: ⚡ Referring Doctor / Hospital */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">⚡ REFERRING DOCTOR / CLINIC</span>
                  <button
                    type="button"
                    onClick={() => {
                      setNewPatient(prev => ({
                        ...prev,
                        referredBy: 'Self',
                        referrerId: null,
                        referrerIsDoctor: false,
                        referrerSupportedByDoctor: ownerDetails?.name || '',
                      }));
                      setReferrers([]);
                      setReferrerSuggestions([]);
                    }}
                    style={{
                      background: (newPatient.referredBy || '').trim().toLowerCase() === 'self' ? '#0f52ba' : '#f0f7ff',
                      color: (newPatient.referredBy || '').trim().toLowerCase() === 'self' ? 'white' : '#0f52ba',
                      border: '1.5px solid #0f52ba',
                      padding: '5px 12px',
                      borderRadius: '12px',
                      fontSize: '11px',
                      fontWeight: 900,
                      cursor: 'pointer'
                    }}
                  >🚶 SELF / WALK-IN</button>
                </div>

                {/* Quick Referrers Tray */}
                {quickRefs.length > 0 && (
                  <div className="android-form-group">
                    <label className="android-label">
                      <span>QUICK PICK REFERRERS</span>
                      <span className="android-label-hint">1-Tap Select</span>
                    </label>
                    <div className="android-quick-tray">
                      {quickRefs.map(qr => {
                        const isSel = newPatient.referredBy === qr.name;
                        return (
                          <button
                            key={qr.referrerId || qr.name}
                            type="button"
                            className={`android-quick-chip ${isSel ? 'selected' : ''}`}
                            onClick={() => setNewPatient({ ...newPatient, referredBy: qr.name, referrerId: qr.referrerId || null })}
                          >👨‍⚕️ {qr.name}</button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="android-form-group" style={{ marginTop: '6px', position: 'relative' }}>
                  <label className="android-label">
                    <span>SEARCH OR TYPE REFERRER <span style={{ color: '#e74c3c' }}>*</span></span>
                    <span style={{ fontSize: '11px', color: '#0f52ba', fontWeight: 700 }}>Auto-adds on booking</span>
                  </label>
                  <input
                    type="text"
                    placeholder="Search existing or type new doctor name..."
                    className="android-input"
                    value={newPatient.referredBy || ''}
                    onChange={e => {
                      const val = e.target.value;
                      setNewPatient({ ...newPatient, referredBy: val, referrerId: null });
                      searchReferrers(val);
                    }}
                  />
                  {referrerSuggestions.length > 0 && (
                    <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', borderRadius: '12px', border: '1.5px solid #0f52ba', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', zIndex: 100, maxHeight: '180px', overflowY: 'auto', marginTop: '4px' }}>
                      {referrerSuggestions.map((s, i) => (
                        <div
                          key={s.referrer?.referrerId || i}
                          onClick={() => {
                            setNewPatient({ ...newPatient, referredBy: s.referrer?.name || '', referrerId: s.referrer?.referrerId || null });
                            setReferrerSuggestions([]);
                          }}
                          style={{ padding: '10px 14px', borderBottom: '1px solid #f1f5f9', fontSize: '13px', fontWeight: 800, color: '#0f172a', cursor: 'pointer' }}
                        >👨‍⚕️ {s.referrer?.name} <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>• {s.referrer?.contact || 'No contact'}</span></div>
                      ))}
                    </div>
                  )}
                </div>

                {/* New Referral Source Choice (Doctor vs Other Person) */}
                {newPatient.referredBy && (newPatient.referredBy || '').trim().toLowerCase() !== 'self' && !newPatient.referrerId && (() => {
                  const refIsDoctor = newPatient.referrerIsDoctor !== false;
                  return (
                    <div style={{ marginTop: '12px', padding: '12px', borderRadius: '14px', background: '#f8fafc', border: '1.5px solid #cbd5e1', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 900, color: '#475569', letterSpacing: '0.5px' }}>
                        WHO IS THIS NEW REFERRAL? <span style={{ color: '#0f52ba' }}>(Select One)</span>
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {[{ k: true, icon: '👨‍⚕️', label: 'Doctor' }, { k: false, icon: '👤', label: 'Other Person / Agent' }].map(opt => {
                          const active = refIsDoctor === opt.k;
                          return (
                            <button
                              key={String(opt.k)}
                              type="button"
                              onClick={() => setNewPatient({ ...newPatient, referrerIsDoctor: opt.k })}
                              style={{
                                flex: 1, padding: '10px 8px', borderRadius: '12px',
                                border: `2px solid ${active ? '#0f52ba' : '#cbd5e1'}`,
                                background: active ? '#eff6ff' : 'white',
                                color: active ? '#0f52ba' : '#64748b',
                                fontSize: '12px', fontWeight: 900, cursor: 'pointer',
                                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                                transition: 'all 0.15s'
                              }}
                            >
                              <span style={{ fontSize: '16px' }}>{opt.icon}</span>
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                      
                      {/* Optional Contact / Speciality */}
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '2px' }}>
                        <input
                          type="tel"
                          placeholder="Mobile (optional)"
                          className="android-input"
                          style={{ fontSize: '12px', padding: '8px 12px' }}
                          value={newPatient.referrerContact || ''}
                          onChange={e => setNewPatient({ ...newPatient, referrerContact: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                        />
                        {refIsDoctor ? (
                          <input
                            type="text"
                            placeholder="Speciality (optional)"
                            className="android-input"
                            style={{ fontSize: '12px', padding: '8px 12px' }}
                            value={newPatient.referrerSpecialty || ''}
                            onChange={e => setNewPatient({ ...newPatient, referrerSpecialty: e.target.value })}
                          />
                        ) : (
                          <input
                            type="text"
                            placeholder="Agency / City (opt)"
                            className="android-input"
                            style={{ fontSize: '12px', padding: '8px 12px' }}
                            value={newPatient.referrerAddress || ''}
                            onChange={e => setNewPatient({ ...newPatient, referrerAddress: e.target.value })}
                          />
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Supporting Doctor Box (Whenever an Other Person / Agent is selected or being added) */}
                {newPatient.referredBy && (newPatient.referredBy || '').trim().toLowerCase() !== 'self' && newPatient.referrerIsDoctor === false && (
                  <div style={{ marginTop: '10px', padding: '12px', borderRadius: '14px', background: '#fffbeb', border: '1.5px solid #f59e0b' }}>
                    <label style={{ fontSize: '10px', fontWeight: 900, color: '#b45309', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <span>👨‍⚕️</span> SUPPORTING / ATTENDING DOCTOR <span style={{ color: '#e11d48' }}>*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="Doctor name who gets credited..."
                      className="android-input"
                      style={{ fontSize: '13px', background: 'white', border: '1.5px solid #fbbf24' }}
                      value={newPatient.referrerSupportedByDoctor || ''}
                      onChange={e => setNewPatient({ ...newPatient, referrerSupportedByDoctor: e.target.value })}
                    />
                  </div>
                )}

                {/* Selected referrer badge feedback */}
                {newPatient.referredBy && (newPatient.referredBy || '').trim().toLowerCase() !== 'self' && (
                  <div style={{ marginTop: '10px', padding: '12px 14px', borderRadius: '14px', background: '#f8fafc', border: '1.5px solid #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                      <span style={{ fontSize: '10px', fontWeight: 900, padding: '3px 8px', borderRadius: '999px', background: newPatient.referrerIsDoctor !== false ? '#eff6ff' : '#fef3c7', color: newPatient.referrerIsDoctor !== false ? '#1d4ed8' : '#b45309', flexShrink: 0 }}>
                        {newPatient.referrerIsDoctor !== false ? '👨‍⚕️ Doctor' : '👤 Other Person'}
                      </span>
                      <span style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{newPatient.referredBy}</span>
                    </div>
                    {!newPatient.referrerId && (
                      <span style={{ fontSize: '11px', color: '#0f52ba', fontWeight: 800, flexShrink: 0 }}>Auto-created on save</span>
                    )}
                  </div>
                )}
              </div>
            </>
          )}

          {isStep2 && (
            <>
              {/* Card 1: ⚡ 1-Click Modality Picker */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">1. SELECT STUDY MODALITY</span>
                  <span className="android-label-hint">Required</span>
                </div>
                <div className="android-modality-grid">
                  {MODALITIES.map(m => {
                    const active = newBooking.modality === m;
                    return (
                      <div
                        key={m}
                        className={`android-modality-tile ${active ? 'active' : ''}`}
                        onClick={() => setNewBooking({ ...newBooking, modality: m, service: '', amount: '', referralCutValue: 0 })}
                      >
                        <span className="mod-icon">{modEmojis[m] || MODALITY_ICONS[m] || '📌'}</span>
                        <span className="mod-name">{m}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Card 2: ⚡ 1-Click Procedure Quick Picks */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">2. ⚡ 1-CLICK PROCEDURES & PRICE</span>
                  <span className="android-label-hint">Instant Select</span>
                </div>
                {quickProcedures.length > 0 && (
                  <div className="android-form-group">
                    <label className="android-label">TOP {newBooking.modality} PROCEDURES (TAP TO FILL)</label>
                    <div className="android-service-grid">
                      {quickProcedures.map(name => {
                        const reg = serviceRegistry.find(s => s.modality === newBooking.modality && s.serviceName === name);
                        const isSel = newBooking.service === name;
                        return (
                          <div
                            key={name}
                            className={`android-service-card ${isSel ? 'selected' : ''}`}
                            onClick={() => {
                              if (reg) {
                                setNewBooking(prev => ({
                                  ...prev,
                                  service: name,
                                  amount: reg.amount,
                                  referralCutValue: reg.referralCutValue || 0
                                }));
                              } else {
                                setNewBooking(prev => ({ ...prev, service: name }));
                              }
                            }}
                          >
                            <span className="srv-title">{name}</span>
                            <span className="srv-price">
                              <span>₹{reg ? reg.amount : '---'}</span>
                              {isSel && <span className="srv-badge">✓ SEL</span>}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Manual Service & Price Input */}
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '10px', marginTop: '6px' }}>
                  <div className="android-form-group">
                    <label className="android-label">PROCEDURE NAME</label>
                    <input
                      type="text"
                      required
                      placeholder="e.g. USG Whole Abdomen"
                      className="android-input"
                      value={newBooking.service}
                      onChange={e => {
                        const val = e.target.value;
                        setNewBooking(prev => ({ ...prev, service: val }));
                        const match = serviceRegistry.find(s => s.modality === newBooking.modality && s.serviceName.toLowerCase() === val.toLowerCase());
                        if (match) {
                          setNewBooking(prev => ({ ...prev, amount: match.amount, referralCutValue: match.referralCutValue || 0 }));
                        }
                      }}
                    />
                  </div>
                  <div className="android-form-group">
                    <label className="android-label">PRICE (₹)</label>
                    <input
                      type="number"
                      required
                      placeholder="Amount"
                      className="android-input"
                      style={{ fontWeight: 950, color: '#059669' }}
                      value={newBooking.amount}
                      onChange={e => setNewBooking({ ...newBooking, amount: e.target.value })}
                    />
                  </div>
                </div>
              </div>

              {/* Card 3: Lead Specialist & Priority */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">👨‍⚕️ LEAD SPECIALIST & PRIORITY</span>
                </div>
                {doctors.length > 0 && (
                  <div className="android-form-group">
                    <label className="android-label">ASSIGN SPECIALIST ON DUTY</label>
                    <div className="android-quick-tray">
                      {doctors.map((d, idx) => {
                        const isSel = newBooking.doctor === d;
                        return (
                          <button
                            key={`${d}_${idx}`}
                            type="button"
                            className={`android-quick-chip ${isSel ? 'selected' : ''}`}
                            onClick={() => setNewBooking({ ...newBooking, doctor: d })}
                          >👨‍⚕️ {d}</button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="android-form-group" style={{ marginTop: '6px' }}>
                  <label className="android-label">STUDY PRIORITY</label>
                  <div className="android-segmented-control">
                    {['ROUTINE', 'URGENT', 'STAT'].map(pri => (
                      <button
                        key={pri}
                        type="button"
                        className={`android-segmented-btn ${newBooking.priority === pri ? 'active' : ''}`}
                        onClick={() => setNewBooking({ ...newBooking, priority: pri })}
                      >
                        {pri === 'ROUTINE' ? '🟢 ROUTINE' : pri === 'URGENT' ? '🟡 URGENT' : '🔴 STAT / EMERG'}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Card 4: Clinical Notes */}
              <div className="android-card">
                <div className="android-card-header">
                  <span className="android-card-title">📝 CLINICAL INDICATION / NOTES</span>
                </div>
                <textarea
                  rows="2"
                  placeholder="Optional history, symptoms, or special instructions..."
                  className="android-input"
                  style={{ resize: 'none', height: 'auto' }}
                  value={newBooking.notes || ''}
                  onChange={e => setNewBooking({ ...newBooking, notes: e.target.value })}
                />
              </div>
            </>
          )}
        </div>

        {/* Fixed Bottom Action Bar */}
        <div className="android-booking-bottombar">
          {isStep1 ? (
            <>
              <button
                type="button"
                className="android-btn-secondary"
                onClick={() => { setIsBookingOpen(false); resetBooking(); }}
              >✕ CANCEL</button>
              <button
                type="button"
                className="android-btn-primary"
                onClick={handleProceedToDetails}
              >NEXT: STUDY DETAILS ➔</button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="android-btn-secondary"
                onClick={() => setBookingStep(1)}
              >← BACK</button>
              <button
                type="button"
                className="android-btn-primary success"
                onClick={handleBookAppointment}
              >🚀 CONFIRM • ₹{newBooking.amount || '0'}</button>
            </>
          )}
        </div>
      </div>
    );
  };

  // ============================================================
  //  BOOKING DRAWER
  // ============================================================
  const renderDrawer = () => {
    if (!isBookingOpen) return null;
    if (isMobile) return renderMobileAndroidBooking();

    const isStep1 = bookingStep === 1;
    const isStep2 = bookingStep === 2;
    const isStep3 = bookingStep === 3;

    if (isBookingOpen) return (
      <div className="drawer-overlay">
        <div className="drawer-content booking-drawer-width" onClick={e => e.stopPropagation()}>
          {/* Header — padding shrinks on phones so the title isn't
              pinched between huge whitespace gutters. Letter-spacing
              on the phase line drops too (long captions like
              "Clinical Configuration" otherwise wrap awkwardly). */}
          <div className="drawer-header" style={{
            background: 'linear-gradient(135deg, #0a1628 0%, #0f52ba 100%)',
            color: 'white',
            padding: isMobile ? '14px 16px' : '16px 30px',
            border: 'none',
          }}>
            <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '4px' }}>
                <h2 style={{ fontSize: isMobile ? '16px' : '18px', fontWeight: 900, margin: 0 }}>NEW APPOINTMENT</h2>
              </div>
              <p style={{
                fontSize: isMobile ? '10px' : '11px',
                opacity: 0.7, textTransform: 'uppercase',
                letterSpacing: isMobile ? '0.5px' : '1px',
                margin: 0,
              }}>
                Step {bookingStep}: {isStep1 ? 'Patient Details' : 'Appointment Details'}
              </p>
            </div>
            <button className="btn-close" style={{ color: 'white', fontSize: '28px', flexShrink: 0 }} onClick={() => setIsBookingOpen(false)}>✕</button>
          </div>

          <div style={{ padding: isMobile ? '0 16px' : '0 30px', marginTop: '12px' }}>
            <div style={{ display: 'flex', gap: '4px' }}>
              {[1,2].map(s => (
                <div key={s} style={{
                  flex: 1, height: '5px', borderRadius: '3px',
                  background: s <= bookingStep ? 'linear-gradient(90deg, #0f52ba, #00f2fe)' : '#eef0f2',
                  transition: 'background 0.4s ease',
                }} />
              ))}
            </div>
          </div>

          <div className="drawer-body" style={{ paddingTop: '10px' }} ref={drawerBodyRef}>
            {isStep1 && (
              <div className="quest-step-container" style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                
                {/* Remaining Form in Two Columns */}
                <div style={{
                  display: 'flex',
                  flexDirection: isMobile ? 'column' : 'row',
                  gap: '24px',
                  alignItems: 'stretch'
                }}>
                  {/* Left Column: Patient Details */}
                  <div style={{ flex: 1.2, display: 'flex', flexDirection: 'column', gap: '15px' }}>
                    <div style={{ background: 'white', padding: '16px 20px', borderRadius: '14px', border: '2px dashed #dde5f5' }}>
                      <label style={{ fontSize: '10px', color: '#0f52ba', fontWeight: 800, marginBottom: '12px', display: 'block', letterSpacing: '1px' }}>ENTER PATIENT DETAILS</label>
                      
                      <div style={{ 
                        display: 'grid', 
                        gridTemplateColumns: '1fr', 
                        gap: '10px' 
                      }}>
                        <div className="form-group" style={{ marginBottom: '4px' }}>
                          <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>FULL NAME <span style={{ color: '#e74c3c' }}>*</span></label>
                          <input 
                            type="text" 
                            required 
                            placeholder="e.g. Michael Thorne" 
                            style={{ 
                              width: '100%',
                              fontSize: '13px', 
                              padding: '8px 12px',
                              borderRadius: '10px',
                              border: showBookingValidation && !newPatient.name.trim() ? '1.5px solid #e74c3c' : '1.5px solid #dee2e6',
                              background: showBookingValidation && !newPatient.name.trim() ? '#fff5f5' : 'white',
                              outline: 'none', fontWeight: 600
                            }} 
                            value={newPatient.name}
                            onChange={e => { setNewPatient({...newPatient, name: e.target.value}); setNewBooking({...newBooking, patientId: ''}); }}
                          />
                        </div>

                        {/* ── Ambient duplicate hint — the system finds the likely
                            existing patient for the operator, no search needed. ── */}
                        {!dupDismissed && !newBooking.patientId && patientDuplicates.length > 0 && (
                          <div style={{
                            marginBottom: '8px', borderRadius: '14px', overflow: 'hidden',
                            border: '1.5px solid #fde68a', background: '#fffbeb',
                            boxShadow: '0 6px 18px rgba(217,119,6,0.06)',
                          }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px', borderBottom: '1px solid #fef3c7' }}>
                              <span style={{ fontSize: '9px', fontWeight: 900, color: '#b45309', letterSpacing: '0.8px' }}>
                                ⚠ POSSIBLE EXISTING PATIENT{patientDuplicates.length > 1 ? 'S' : ''}
                              </span>
                              <button
                                type="button"
                                onClick={() => setDupDismissed(true)}
                                style={{ background: 'none', border: 'none', color: '#92400e', fontSize: '10px', fontWeight: 800, cursor: 'pointer', letterSpacing: '0.3px' }}
                              >NEW PATIENT ✕</button>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                              {patientDuplicates.map((d, i) => {
                                const p = d.patient;
                                const tag = d.tier === 'high' ? { t: 'LIKELY SAME', c: '#b91c1c', bg: '#fee2e2' }
                                          : d.tier === 'family' ? { t: 'SAME PHONE', c: '#92400e', bg: '#fef3c7' }
                                          : { t: 'POSSIBLE', c: '#9a3412', bg: '#ffedd5' };
                                return (
                                  <div key={p.id || i} style={{
                                    display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap',
                                    padding: '10px 12px', borderTop: i ? '1px solid #fef3c7' : 'none',
                                  }}>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '13px', fontWeight: 900, color: '#1e293b' }}>{(p.fullName || p.name || '').toUpperCase()}</span>
                                        <span style={{ fontSize: '8px', fontWeight: 950, color: tag.c, background: tag.bg, padding: '2px 7px', borderRadius: '20px', letterSpacing: '0.5px' }}>{tag.t}</span>
                                      </div>
                                      <div style={{ fontSize: '10px', color: '#64748b', fontWeight: 700, marginTop: '2px' }}>
                                        {[p.patientIdentifier || p.id, p.mobile, formatPatientAge ? formatPatientAge(p.age) : p.age, p.gender].filter(Boolean).join(' · ')}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const { value: ageVal, unit: ageUnitVal } = parsePatientAge(p.age);
                                        setNewBooking(prev => ({ ...prev, patientId: p.id || p.patientId }));
                                        setNewPatient({
                                          name: p.fullName || p.name || '',
                                          mobile: p.mobile || '',
                                          age: ageVal,
                                          ageUnit: ageUnitVal,
                                          gender: p.gender || 'Female',
                                          village: p.village || '',
                                          block: p.block || '',
                                          district: p.district || '',
                                          address: p.address || '',
                                          referredBy: p.referredBy || '',
                                          sourceOfInfo: p.sourceOfInfo || '',
                                          referrerId: p.referrerId || null,
                                          referrerContact: '', referrerAddress: '',
                                        });
                                        setPatientDuplicates([]);
                                      }}
                                      style={{ padding: '8px 14px', borderRadius: '10px', border: 'none', background: '#0f52ba', color: 'white', fontSize: '11px', fontWeight: 900, cursor: 'pointer', whiteSpace: 'nowrap' }}
                                    >THIS IS THEM</button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                          <div className="form-group" style={{ marginBottom: '4px' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>AGE <span style={{ color: '#e74c3c' }}>*</span></label>
                            {/* Number + Y/M/D unit toggle. Use M for babies
                                under 2y, D for newborns under a month. The
                                input + buttons share the same border so it
                                looks like one control, not two stuck side
                                by side. */}
                            <div style={{
                              display: 'flex', alignItems: 'stretch',
                              border: showBookingValidation && !newPatient.age.trim() ? '1.5px solid #e74c3c' : '1.5px solid #dee2e6',
                              borderRadius: '10px',
                              background: showBookingValidation && !newPatient.age.trim() ? '#fff5f5' : 'white',
                              overflow: 'hidden',
                            }}>
                              <input
                                type="text"
                                required
                                placeholder={newPatient.ageUnit === 'M' ? '6' : newPatient.ageUnit === 'D' ? '15' : '25'}
                                inputMode="numeric"
                                style={{
                                  flex: 1, minWidth: 0,
                                  fontSize: '13px',
                                  padding: '8px 10px',
                                  border: 'none', outline: 'none',
                                  background: 'transparent',
                                }}
                                value={newPatient.age}
                                onChange={e => setNewPatient({...newPatient, age: e.target.value.replace(/[^0-9.]/g, '')})}
                              />
                              <div style={{ display: 'flex', borderLeft: '1.5px solid #dee2e6' }}>
                                {['Y', 'M', 'D'].map(u => {
                                  const active = newPatient.ageUnit === u;
                                  return (
                                    <button
                                      key={u}
                                      type="button"
                                      onClick={() => setNewPatient({...newPatient, ageUnit: u})}
                                      title={u === 'Y' ? 'Years' : u === 'M' ? 'Months' : 'Days'}
                                      style={{
                                        background: active ? '#0f52ba' : 'transparent',
                                        color: active ? 'white' : '#64748b',
                                        border: 'none',
                                        padding: '0 10px',
                                        fontSize: '11px', fontWeight: 900, letterSpacing: '0.5px',
                                        cursor: 'pointer',
                                        transition: 'background 0.15s',
                                      }}
                                    >{u}</button>
                                  );
                                })}
                              </div>
                            </div>
                          </div>
                          <div className="form-group" style={{ marginBottom: '4px' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', marginBottom: '4px', display: 'block' }}>GENDER</label>
                            {/* F / M toggle — same control idiom as the age unit buttons. */}
                            <div style={{ display: 'flex', alignItems: 'stretch', border: '1.5px solid #dee2e6', borderRadius: '10px', overflow: 'hidden', height: '38px' }}>
                              {[{ v: 'Female', l: 'F' }, { v: 'Male', l: 'M' }].map(g => {
                                const active = newPatient.gender === g.v;
                                return (
                                  <button
                                    key={g.v}
                                    type="button"
                                    onClick={() => setNewPatient({...newPatient, gender: g.v})}
                                    title={g.v}
                                    style={{
                                      flex: 1,
                                      background: active ? '#0f52ba' : 'transparent',
                                      color: active ? 'white' : '#64748b',
                                      border: 'none',
                                      fontSize: '13px', fontWeight: 900, letterSpacing: '0.5px',
                                      cursor: 'pointer', transition: 'background 0.15s',
                                    }}
                                  >{g.l}</button>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                        <div className="form-group" style={{ marginBottom: '4px' }}>
                          <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>MOBILE <span style={{ color: '#94a3b8', fontWeight: 600 }}>(optional)</span></label>
                          <input
                            type="tel"
                            placeholder="10-digit mobile (optional)"
                            style={{
                              width: '100%',
                              fontSize: '13px',
                              padding: '8px 12px',
                              borderRadius: '10px',
                              borderColor: (newPatient.mobile.length > 0 && !isMobileValid) ? '#e74c3c' : '#dee2e6',
                              boxShadow: (newPatient.mobile.length > 0 && !isMobileValid) ? '0 0 0 1px #e74c3c' : 'none',
                              outline: 'none', fontWeight: 600
                            }}
                            value={newPatient.mobile}
                            onChange={e => {
                              const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                              setNewPatient({...newPatient, mobile: val});
                              setNewBooking({...newBooking, patientId: ''});
                            }}
                          />
                          {newPatient.mobile.length > 0 && !isMobileValid && (
                            <div style={{ fontSize: '8px', color: '#e74c3c', fontWeight: 800, marginTop: '2px', letterSpacing: '0.5px' }}>
                              Exactly 10 digits required.
                            </div>
                          )}
                        </div>
                        <div className="form-group" style={{ marginBottom: '4px' }}>
                          <label style={{ fontSize: '10px', fontWeight: 800, color: '#0f52ba', letterSpacing: '0.5px', marginBottom: '4px', display: 'block' }}>SOURCE OF INFORMATION</label>
                          <PatientSourceSelect variant="field" value={newPatient.sourceOfInfo || ''} onChange={v => setNewPatient({ ...newPatient, sourceOfInfo: v })} />
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px' }}>
                          <div className="form-group" style={{ marginBottom: '4px' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>VILLAGE</label>
                            <input type="text" placeholder="Village" style={{ fontSize: '13px', padding: '8px 10px', borderRadius: '10px' }} value={newPatient.village} onChange={e => setNewPatient({...newPatient, village: e.target.value})} />
                          </div>
                          <div className="form-group" style={{ marginBottom: '4px' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>BLOCK</label>
                            <input type="text" placeholder="Block" style={{ fontSize: '13px', padding: '8px 10px', borderRadius: '10px' }} value={newPatient.block || ''} onChange={e => setNewPatient({...newPatient, block: e.target.value})} />
                          </div>
                          <div className="form-group" style={{ marginBottom: '4px' }}>
                            <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>DISTRICT</label>
                            <input type="text" placeholder="District" style={{ fontSize: '13px', padding: '8px 10px', borderRadius: '10px' }} value={newPatient.district} onChange={e => setNewPatient({...newPatient, district: e.target.value})} />
                          </div>
                        </div>
                        <div className="form-group" style={{ marginBottom: '4px' }}>
                          <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>ADDRESS / RESIDENCE DATA</label>
                          <input 
                            type="text" 
                            placeholder="Street, Landmark..." 
                            style={{ width: '100%', fontSize: '13px', padding: '8px 10px', height: '38px', borderRadius: '10px', border: '1.5px solid #dee2e6' }} 
                            value={newPatient.address} 
                            onChange={e => setNewPatient({...newPatient, address: e.target.value})} 
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Referred By & Proceed */}
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '15px' }}>
                    <div style={{ background: 'white', padding: '16px 20px', borderRadius: '14px', border: '2px dashed #dde5f5', height: '100%', display: 'flex', flexDirection: 'column' }}>
                      <label style={{ fontSize: '10px', color: '#0f52ba', fontWeight: 800, marginBottom: '12px', display: 'block', letterSpacing: '1px' }}>REFERRAL SOURCE</label>
                      
                      <div className="form-group" style={{ position: 'relative', flex: 1 }}>
                        <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b', marginBottom: '6px', display: 'block' }}>REFERRED BY <span style={{ color: '#ef4444' }}>*</span></label>
                        {/* Search OR type. If the typed name matches no existing
                            referrer, it becomes a brand-new referral source on
                            proceed — no separate "add" button needed. */}
                        <div style={{ position: 'relative' }}>
                          <input
                            type="text"
                            placeholder="Search or type referrer..."
                            value={newPatient.referredBy}
                            style={{
                              width: '100%', padding: '8px 12px', borderRadius: '10px',
                              border: '1.5px solid #dee2e6', fontSize: '13px', fontWeight: 600,
                              outline: 'none', background: '#f8fafc'
                            }}
                            onChange={e => {
                              const val = e.target.value;
                              setNewPatient({...newPatient, referredBy: val, referrerId: null});
                              searchReferrers(val);
                            }}
                          />
                          {newPatient.referredBy && !newPatient.referrerId && referrers.length > 0 && !referrers.some(r => r.name === newPatient.referredBy) && (
                            <div style={{
                              position: 'absolute', top: '100%', left: 0, right: 0,
                              background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px',
                              boxShadow: '0 10px 30px rgba(0,0,0,0.1)', zIndex: 100,
                              maxHeight: '150px', overflowY: 'auto', marginTop: '4px'
                            }}>
                              {referrers.map(r => {
                                const rIsDoctor = r.isDoctor !== false;
                                const cred = [r.specialty, r.degree].filter(Boolean).join(' · ');
                                return (
                                <div
                                  key={r.referrerId || r.id}
                                  onClick={() => {
                                    // Capture the chosen referrer's profile so the
                                    // selected-detail line + the booking payload carry
                                    // their speciality/degree/type.
                                    setNewPatient({
                                      ...newPatient,
                                      referredBy: r.name,
                                      referrerId: r.referrerId || r.id,
                                      referrerIsDoctor: rIsDoctor,
                                      referrerSpecialty: r.specialty || '',
                                      referrerDegree: r.degree || '',
                                      referrerContact: r.contact || newPatient.referrerContact || '',
                                      referrerAddress: r.address || '',
                                      referrerSupportedByDoctor: (!rIsDoctor) ? (r.supportedByDoctor || ownerDetails?.name || '') : '',
                                    });
                                    setReferrers([]);
                                  }}
                                  style={{ padding: '10px 15px', borderBottom: '1px solid #f8fafc', cursor: 'pointer', fontSize: '12px' }}
                                  onMouseOver={e => e.currentTarget.style.background = '#f0f4ff'}
                                  onMouseOut={e => e.currentTarget.style.background = 'white'}
                                >
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                    <span style={{ fontSize: '8px', fontWeight: 900, padding: '1px 6px', borderRadius: '999px', background: rIsDoctor ? '#eff6ff' : '#fef3c7', color: rIsDoctor ? '#1d4ed8' : '#b45309' }}>{rIsDoctor ? '👨‍⚕️ Doctor' : '👤 Other'}</span>
                                    <strong>{r.name}</strong>
                                    {r.contact && <span style={{ color: '#888', fontSize: '10px' }}>{r.contact}</span>}
                                  </div>
                                  {(cred || r.address) && (
                                    <div style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', marginTop: '2px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                      {cred && <span>{cred}</span>}
                                      {r.address && <span style={{ color: '#94a3b8' }}>📍 {r.address}</span>}
                                    </div>
                                  )}
                                </div>
                                );
                              })}
                            </div>
                          )}
                        </div>

                        {/* Selected existing referrer — show their type + speciality/
                            degree so the operator can confirm the right person. */}
                        {newPatient.referrerId && (newPatient.referredBy || '').trim().toLowerCase() !== 'self' && (
                          <div style={{ marginTop: '8px', padding: '8px 11px', borderRadius: '10px', background: '#f0f7ff', border: '1px solid #dbeafe', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontSize: '9px', fontWeight: 900, padding: '2px 8px', borderRadius: '999px', background: newPatient.referrerIsDoctor !== false ? '#eff6ff' : '#fef3c7', color: newPatient.referrerIsDoctor !== false ? '#1d4ed8' : '#b45309' }}>{newPatient.referrerIsDoctor !== false ? '👨‍⚕️ Doctor' : '👤 Other person'}</span>
                              <span style={{ fontSize: '12px', fontWeight: 900, color: '#0f172a' }}>{newPatient.referredBy}</span>
                              {[newPatient.referrerSpecialty, newPatient.referrerDegree].filter(Boolean).length > 0 && (
                                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b' }}>{[newPatient.referrerSpecialty, newPatient.referrerDegree].filter(Boolean).join(' · ')}</span>
                              )}
                              {newPatient.referrerAddress && (
                                <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#94a3b8' }}>📍 {newPatient.referrerAddress}</span>
                              )}
                            </div>
                            
                            {/* If an agent/"Other person" is selected, ALWAYS show their supporting doctor */}
                            {newPatient.referrerIsDoctor === false && (
                              <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                <label style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                  <span>👨‍⚕️</span> REFERRING DOCTOR <span style={{ color: '#e11d48' }}>*</span>
                                </label>
                                <div style={{ position: 'relative' }}>
                                  <input 
                                    value={newPatient.referrerSupportedByDoctor || ''} 
                                    onChange={e => {
                                      setNewPatient({ ...newPatient, referrerSupportedByDoctor: e.target.value, referrerSupportedSpecialty: '', referrerSupportedDegree: '', referrerSupportedAddress: '' });
                                      if (e.target.value.trim().length > 1) searchReferrers(e.target.value);
                                      else setReferrers([]);
                                    }} 
                                    placeholder="Doctor name"
                                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: `1.5px solid ${!String(newPatient.referrerSupportedByDoctor || '').trim() ? '#f59e0b' : '#dee2e6'}`, fontSize: '12px', fontWeight: 600, background: 'white', boxSizing: 'border-box', outline: 'none' }} 
                                  />
                                  {(() => {
                                    const q = String(newPatient.referrerSupportedByDoctor || '').trim().toLowerCase();
                                    if (q.length < 1) return null;
                                    const matches = (referrers || [])
                                      .filter(r => r.isDoctor !== false && (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                                      .slice(0, 5);
                                    if (matches.length === 0) return null;
                                    return (
                                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40, background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 6px 18px rgba(15,23,42,0.12)', marginTop: '4px', maxHeight: '170px', overflowY: 'auto' }}>
                                        {matches.map(d => (
                                          <div key={d.referrerId || d.name}
                                            onMouseDown={() => setNewPatient({ ...newPatient, referrerSupportedByDoctor: d.name, referrerSupportedSpecialty: d.specialty || '', referrerSupportedDegree: d.degree || '', referrerSupportedAddress: d.address || '' })}
                                            style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b' }}>{d.name}</div>
                                            {(d.specialty || d.degree) && (
                                              <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{[d.specialty, d.degree].filter(Boolean).join(' · ')}</div>
                                            )}
                                            {d.address && (
                                              <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px', fontWeight: 600 }}>📍 {d.address}</div>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  {(newPatient.referrerSupportedSpecialty || newPatient.referrerSupportedDegree || newPatient.referrerSupportedAddress) && (
                                    <div style={{ padding: '6px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                      {(newPatient.referrerSupportedSpecialty || newPatient.referrerSupportedDegree) && (
                                        <span style={{ fontSize: '10.5px', color: '#475569', fontWeight: 700 }}>{[newPatient.referrerSupportedSpecialty, newPatient.referrerSupportedDegree].filter(Boolean).join(' · ')}</span>
                                      )}
                                      {newPatient.referrerSupportedAddress && (
                                        <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600 }}>📍 {newPatient.referrerSupportedAddress}</span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              </div>
                            )}
                          </div>
                        )}

                        {/* Self / walk-in — no external referrer. Credits the centre's
                            own doctor by default (overridable in the Supporting doctor
                            field), so a self-referred patient's commission lands on the
                            in-house doctor. */}
                        <div style={{ marginTop: '8px' }}>
                          <button
                            type="button"
                            onClick={() => {
                              // Self / walk-in — no commission, but default the
                              // attending doctor to the clinic's own doctor so the
                              // reporting page still has a doctor name to use.
                              setNewPatient(prev => ({
                                ...prev,
                                referredBy: 'Self',
                                referrerId: null,
                                referrerIsDoctor: false,
                                referrerSupportedByDoctor: ownerDetails?.name || '',
                              }));
                              setReferrers([]);
                              setReferrerSuggestions([]);
                            }}
                            style={{
                              padding: '6px 14px', borderRadius: '20px',
                              border: (newPatient.referredBy || '').trim().toLowerCase() === 'self' ? '1.5px solid #0f52ba' : '1px solid #dbeafe',
                              background: (newPatient.referredBy || '').trim().toLowerCase() === 'self' ? '#0f52ba' : '#f0f7ff',
                              color: (newPatient.referredBy || '').trim().toLowerCase() === 'self' ? 'white' : '#0f52ba',
                              fontSize: '10px', fontWeight: 900, cursor: 'pointer', letterSpacing: '0.3px',
                            }}
                          >🏥 Self / walk-in</button>
                          {(newPatient.referredBy || '').trim().toLowerCase() === 'self' && (
                            <div style={{ marginTop: '8px' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '7px', padding: '8px 11px', borderRadius: '10px', background: '#fff7ed', border: '1.5px solid #fed7aa' }}>
                                <span style={{ fontSize: '13px' }}>ℹ️</span>
                                <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#9a3412', lineHeight: 1.4 }}>Self / walk-in — <b>not eligible for any referral commission</b>.</span>
                              </div>
                              <label style={{ fontSize: '9px', fontWeight: 900, color: '#64748b', letterSpacing: '0.5px', margin: '10px 0 5px', display: 'block' }}>DOCTOR FOR THIS VISIT <span style={{ fontWeight: 700, color: '#94a3b8' }}>· used on the report</span></label>
                              <input value={newPatient.referrerSupportedByDoctor || ''} onChange={e => setNewPatient({ ...newPatient, referrerSupportedByDoctor: e.target.value })} placeholder="Doctor name"
                                style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1.5px solid #dee2e6', fontSize: '13px', fontWeight: 600, background: '#f8fafc', boxSizing: 'border-box', outline: 'none' }} />
                            </div>
                          )}
                        </div>

                        {/* Top 3 most-frequent referring persons — one tap to fill.
                            Shown only when the field is empty. */}
                        {newPatient.referredBy.trim().length === 0 && topReferrers.length > 0 && (
                          <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                            <span style={{ fontSize: '8px', fontWeight: 900, color: '#94a3b8', letterSpacing: '0.5px', width: '100%' }}>TOP REFERRED BY</span>
                            {topReferrers.map(name => {
                              const match = referrers.find(r => r.name === name);
                              return (
                                <button
                                  key={name}
                                  type="button"
                                  onClick={() => {
                                    setNewPatient(prev => ({ ...prev, referredBy: name, referrerId: match ? (match.referrerId || match.id) : null,
                                      referrerIsDoctor: match ? (match.isDoctor !== false) : prev.referrerIsDoctor,
                                      referrerSpecialty: match?.specialty || '', referrerDegree: match?.degree || '', referrerContact: match?.contact || prev.referrerContact || '',
                                      referrerAddress: match?.address || prev.referrerAddress || '',
                                      referrerSupportedByDoctor: (match && match.isDoctor === false) ? (match.supportedByDoctor || ownerDetails?.name || '') : '',
                                    }));
                                    setReferrers([]);
                                  }}
                                  style={{ padding: '5px 11px', borderRadius: '20px', border: '1px solid #dbeafe', background: '#f0f7ff', color: '#0f52ba', fontSize: '10px', fontWeight: 800, cursor: 'pointer' }}
                                >
                                  {name}
                                </button>
                              );
                            })}
                          </div>
                        )}

                        {/* "Did you mean" — fuzzy near-duplicate referrers so the
                            operator links an existing partner instead of spawning
                            "Dr Sharma" / "Dr. Sharmaa" as a second record. */}
                        {!newPatient.referrerId && referrerSuggestions.length > 0 && (
                          <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                            <span style={{ fontSize: '8px', fontWeight: 900, color: '#b45309', letterSpacing: '0.5px' }}>{referrerSuggestions.some(s => s.tier === 'high') ? '⚠️ ALREADY EXISTS — TAP TO USE' : 'DID YOU MEAN'}</span>
                            {referrerSuggestions.map(s => (
                              <button
                                key={s.referrer.referrerId || s.referrer.id}
                                type="button"
                                onClick={() => {
                                  setNewPatient(prev => ({ ...prev, referredBy: s.referrer.name, referrerId: s.referrer.referrerId || s.referrer.id,
                                    referrerIsDoctor: s.referrer.isDoctor !== false,
                                    referrerSpecialty: s.referrer.specialty || '', referrerDegree: s.referrer.degree || '', referrerContact: s.referrer.contact || prev.referrerContact || '', referrerAddress: s.referrer.address || prev.referrerAddress || '' }));
                                  setReferrerSuggestions([]);
                                  setReferrers([]);
                                }}
                                style={{ padding: '5px 11px', borderRadius: '20px', border: '1px solid #fde68a', background: '#fffbeb', color: '#92400e', fontSize: '10px', fontWeight: 800, cursor: 'pointer' }}
                              >
                                    {s.referrer.name}{[s.referrer.specialty, s.referrer.degree].filter(Boolean).length ? ` · ${[s.referrer.specialty, s.referrer.degree].filter(Boolean).join(' · ')}` : (s.referrer.contact ? ` · ${s.referrer.contact}` : '')}{s.referrer.address ? ` · 📍 ${s.referrer.address}` : ''}
                              </button>
                            ))}
                          </div>
                        )}

                        {/* New referral source — typed name doesn't match an existing
                            partner. Choice-first: is this a doctor or another person?
                            Hidden for Self (walk-in needs no referrer details). */}
                        {newPatient.referredBy.trim() && newPatient.referredBy.trim().toLowerCase() !== 'self' && !newPatient.referrerId && (() => {
                          const refIsDoctor = newPatient.referrerIsDoctor !== false; // default Doctor
                          const inputStyle = { width: '100%', padding: '8px 12px', borderRadius: '10px', fontSize: '13px', fontWeight: 600, outline: 'none', background: '#f8fafc', border: '1.5px solid #dee2e6', boxSizing: 'border-box' };
                          return (
                          <div style={{ marginTop: '10px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            {/* Step 1 — who is the referral? */}
                            <div>
                              <div style={{ fontSize: '9px', fontWeight: 800, color: '#64748b', letterSpacing: '0.5px', marginBottom: '6px' }}>
                                WHO IS THE REFERRAL?
                              </div>
                              <div style={{ display: 'flex', gap: '8px' }}>
                                {[{ k: true, icon: '👨‍⚕️', label: 'Doctor' }, { k: false, icon: '👤', label: 'Other person' }].map(opt => {
                                  const active = refIsDoctor === opt.k;
                                  return (
                                    <button key={String(opt.k)} type="button"
                                      onClick={() => setNewPatient({ ...newPatient, referrerIsDoctor: opt.k })}
                                      style={{ flex: 1, padding: '12px 10px', borderRadius: '12px', border: `1.5px solid ${active ? '#0f52ba' : '#dee2e6'}`, background: active ? '#eff6ff' : 'white', color: active ? '#0f52ba' : '#64748b', fontSize: '12px', fontWeight: 800, cursor: 'pointer', transition: 'all 0.15s', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                                      <span style={{ fontSize: '18px' }}>{opt.icon}</span>
                                      {opt.label}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* Step 2 — common fields: Mobile + Email */}
                            <div style={{ display: 'flex', gap: '8px', alignItems: 'flex-start' }}>
                              <div style={{ flex: 1 }}>
                                <input type="tel" placeholder="Mobile (optional)" value={newPatient.referrerContact}
                                  onChange={e => setNewPatient({...newPatient, referrerContact: e.target.value.replace(/\D/g, '').slice(0, 10)})}
                                  style={{ ...inputStyle, border: `1.5px solid ${!isReferrerContactValid ? '#e74c3c' : '#dee2e6'}` }} />
                                {!isReferrerContactValid && (
                                  <div style={{ fontSize: '8px', color: '#e74c3c', fontWeight: 800, marginTop: '2px', letterSpacing: '0.5px' }}>
                                    Exactly 10 digits required.
                                  </div>
                                )}
                              </div>
                              <input type="email" placeholder="Email / Gmail (optional)" value={newPatient.referrerEmail || ''}
                                onChange={e => setNewPatient({...newPatient, referrerEmail: e.target.value})} style={{ ...inputStyle, flex: 1 }} />
                            </div>

                            {/* Step 2b — conditional: doctor → speciality+degree; other → supported by doctor */}
                            {refIsDoctor ? (
                              <div style={{ display: 'flex', gap: '8px' }}>
                                <input type="text" placeholder="Speciality (optional)" value={newPatient.referrerSpecialty || ''}
                                  onChange={e => setNewPatient({...newPatient, referrerSpecialty: e.target.value})} style={{ ...inputStyle, flex: 1 }} />
                                <input type="text" placeholder="Degree (optional)" value={newPatient.referrerDegree || ''}
                                  onChange={e => setNewPatient({...newPatient, referrerDegree: e.target.value})} style={{ ...inputStyle, flex: 1 }} />
                              </div>
                            ) : (
                              // Separated block: the payee is an agent, so the
                              // referring doctor they collect for gets its own
                              // clearly-labelled card — distinct from the agent's
                              // own contact fields above.
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '12px', border: `1.5px dashed ${isSupportedDoctorMissing ? '#f59e0b' : '#bfdbfe'}`, background: isSupportedDoctorMissing ? '#fffbeb' : '#f5f9ff' }}>
                                <div style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.6px', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                  <span>👨‍⚕️</span> Referring doctor <span style={{ color: '#e11d48' }}>*</span>
                                  <span style={{ fontSize: '8px', fontWeight: 800, color: '#b45309', letterSpacing: '0.3px' }}>required</span>
                                </div>
                                {/* Supported by doctor — auto-select from existing partner doctors */}
                                <div style={{ position: 'relative' }}>
                                  <input type="text" placeholder="Supporting doctor name — search or type" value={newPatient.referrerSupportedByDoctor || ''}
                                    onChange={e => {
                                      setNewPatient({...newPatient, referrerSupportedByDoctor: e.target.value, referrerSupportedSpecialty: '', referrerSupportedDegree: '', referrerSupportedAddress: ''});
                                      if (e.target.value.trim().length > 1) searchReferrers(e.target.value);
                                      else setReferrers([]);
                                    }}
                                    style={{ ...inputStyle, border: `1.5px solid ${isSupportedDoctorMissing ? '#f59e0b' : '#dee2e6'}` }} />
                                  {(() => {
                                    const q = String(newPatient.referrerSupportedByDoctor || '').trim().toLowerCase();
                                    if (q.length < 1) return null;
                                    const matches = (referrers || [])
                                      .filter(r => r.isDoctor !== false && (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                                      .slice(0, 5);
                                    if (matches.length === 0) return null;
                                    return (
                                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40, background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 6px 18px rgba(15,23,42,0.12)', marginTop: '4px', maxHeight: '170px', overflowY: 'auto' }}>
                                        {matches.map(d => (
                                          <div key={d.referrerId || d.name}
                                            onMouseDown={() => setNewPatient({ ...newPatient, referrerSupportedByDoctor: d.name, referrerSupportedSpecialty: d.specialty || '', referrerSupportedDegree: d.degree || '', referrerSupportedAddress: d.address || '' })}
                                            style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                                            <div style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b' }}>{d.name}</div>
                                            {(d.specialty || d.degree) && (
                                              <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{[d.specialty, d.degree].filter(Boolean).join(' · ')}</div>
                                            )}
                                            {d.address && (
                                              <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px', fontWeight: 600 }}>📍 {d.address}</div>
                                            )}
                                          </div>
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  {newPatient.referrerSupportedAddress && (
                                    <div style={{ padding: '6px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                      <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600 }}>📍 {newPatient.referrerSupportedAddress}</span>
                                    </div>
                                  )}
                                </div>
                                {/* Supporting doctor's profile — auto-filled on pick, editable for a new name */}
                                <div style={{ display: 'flex', gap: '8px' }}>
                                  <input type="text" placeholder="Doctor speciality (optional)" value={newPatient.referrerSupportedSpecialty || ''}
                                    onChange={e => setNewPatient({...newPatient, referrerSupportedSpecialty: e.target.value})} style={{ ...inputStyle, flex: 1 }} />
                                  <input type="text" placeholder="Doctor degree (optional)" value={newPatient.referrerSupportedDegree || ''}
                                    onChange={e => setNewPatient({...newPatient, referrerSupportedDegree: e.target.value})} style={{ ...inputStyle, flex: 1 }} />
                                </div>
                              </div>
                            )}

                            <input type="text" placeholder="Address / clinic (optional)" value={newPatient.referrerAddress}
                              onChange={e => setNewPatient({...newPatient, referrerAddress: e.target.value})} style={inputStyle} />
                          </div>
                          );
                        })()}
                      </div>

                      {newBooking.patientId && (
                        <div style={{
                          background: 'linear-gradient(90deg, #e8f0fe 0%, #fff 100%)',
                          padding: '10px 14px', borderRadius: '12px',
                          borderLeft: '4px solid #0f52ba',
                          display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                          marginTop: '12px', marginBottom: '12px'
                        }}>
                          <div>
                            <div style={{ fontSize: '9px', color: '#0f52ba', fontWeight: 900, background: 'white', padding: '4px 8px', borderRadius: '6px', border: '1px solid #0f52ba' }}>MATCHED</div>
                          </div>
                        </div>
                      )}

                      <div className="drawer-footer" style={{ borderTop: 'none', paddingTop: '10px', marginTop: 'auto' }}>
                        <button
                          className="gamified-btn"
                          disabled={isPatientStepIncomplete}
                          style={{
                            width: '100%',
                            padding: isMobile ? '11px' : '12px',
                            borderRadius: '10px',
                            fontSize: isMobile ? '12px' : '13px',
                            background: isPatientStepIncomplete ? '#94a3b8' : 'linear-gradient(90deg, #0f52ba, #00f2fe)',
                            boxShadow: isPatientStepIncomplete ? 'none' : '0 10px 20px rgba(15, 82, 186, 0.2)',
                            cursor: isPatientStepIncomplete ? 'not-allowed' : 'pointer',
                            opacity: isPatientStepIncomplete ? 0.8 : 1,
                          }}
                          onClick={handleProceedToDetails}
                        >
                          PROCEED {'\u2192'} APPOINTMENT DETAILS
                        </button>
                        {isPatientStepIncomplete && (
                          <div style={{ marginTop: '8px', fontSize: '10px', fontWeight: 700, color: '#94a3b8', textAlign: 'center' }}>
                            {isNewPatientIncomplete
                              ? 'Complete the patient details to continue.'
                              : isReferrerMissing
                              ? 'Referred By is required \u2014 enter a referrer or tap \u201cSelf / walk-in\u201d.'
                              : isSupportedDoctorMissing
                              ? 'Enter the supporting doctor for this referral.'
                              : 'Referrer mobile must be 10 digits or left blank.'}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {isStep2 && (
              <div className="quest-step-container">
                <div style={{
                  display: 'flex',
                  flexDirection: isMobile ? 'column' : 'row',
                  gap: '20px',
                  alignItems: 'stretch'
                }}>
                  {/* Left Column: Clinical Setup — wider so the modality grid,
                      service + price row and multi-service tray have room. */}
                  <div style={{ flex: 1.9, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ background: '#f8f9fa', padding: '12px 14px', borderRadius: '14px', border: '1px solid #eee' }}>
                      <div style={{ marginBottom: '6px' }}>
                        <h3 style={{ fontSize: '11px', fontWeight: 900, color: '#0f52ba', textTransform: 'uppercase', letterSpacing: '1px' }}>1. Select Study Modality</h3>
                      </div>

                      <div className="modality-grid" style={{ gridTemplateColumns: 'repeat(5, 1fr)', gap: '6px', marginBottom: '10px' }}>
                        {MODALITIES.map(m => (
                          <div key={m} className={`modality-card ${newBooking.modality === m ? 'active' : ''}`}
                            style={{ padding: '6px 2px', minHeight: 'auto', display: 'flex', flexDirection: 'column', alignItems: 'center' }}
                            onClick={() => setNewBooking({...newBooking, modality: m, service: '', amount: '', referralCutValue: 0})}
                          >
                            <span className="modality-icon" style={{ fontSize: '11px', fontWeight: 900, marginBottom: '2px', color: newBooking.modality === m ? 'white' : '#0f52ba' }}>{MODALITY_ICONS[m] || 'MOD'}</span>
                            <span className="modality-name" style={{ fontSize: '8px' }}>{m}</span>
                          </div>
                        ))}
                      </div>

                      {/* Service + Price on ONE row — service takes the width,
                          price stays compact beside it. Stacks on mobile. */}
                      <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', gap: '10px', alignItems: 'flex-start' }}>
                      <div className="form-group" style={{ marginTop: '6px', position: 'relative', flex: 2, width: '100%' }}>
                        <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', marginBottom: '4px', display: 'block' }}>2. SERVICE / PROCEDURE <span style={{ color: '#e74c3c' }}>*</span></label>
                        <input
                          id="booking-service-input"
                          type="text"
                          required
                          placeholder="e.g. Chest X-Ray with Lateral"
                          value={newBooking.service}
                          onChange={e => {
                            const val = e.target.value;
                            setNewBooking(prev => ({ ...prev, service: val }));
                            const match = serviceRegistry.find(s => s.modality === newBooking.modality && s.serviceName.toLowerCase() === val.toLowerCase());
                            if (match) {
                              setNewBooking(prev => ({
                                ...prev,
                                amount: match.amount,
                                referralCutValue: match.referralCutValue || 0
                              }));
                            }
                          }} 
                          style={{ fontSize: '13px', padding: '8px 10px', height: '36px', borderRadius: '10px' }} 
                        />

                        {/* Top 3 most-used services for this modality, ranked by
                            how often they've actually been booked. Shown only
                            when the field is empty. If there's little/no history
                            yet, we fill up to 3 from the price registry so a new
                            centre still gets useful one-tap picks. */}
                        {newBooking.service.length === 0 && (() => {
                          const fromHistory  = mostUsedByModality[newBooking.modality] || [];
                          const fromRegistry = serviceRegistry
                            .filter(s => s.modality === newBooking.modality)
                            .map(s => s.serviceName);
                          const suggestions = [...new Set([...fromHistory, ...fromRegistry])]
                            .filter(Boolean)
                            .slice(0, 3);
                          if (suggestions.length === 0) return null;
                          return (
                            <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                              <span style={{ fontSize: '8px', fontWeight: 900, color: '#94a3b8', letterSpacing: '0.5px', width: '100%' }}>MOST USED SERVICES</span>
                              {suggestions.map(name => {
                                const reg = serviceRegistry.find(s => s.modality === newBooking.modality && s.serviceName === name);
                                return (
                                  <button
                                    key={name}
                                    type="button"
                                    onClick={() => {
                                      const mod = String(newBooking.modality || '').toUpperCase();
                                      if (reg) {
                                        // We already know the price — one tap adds it
                                        // straight to the visit, so the user can keep
                                        // tapping picks to build a multi-service visit
                                        // fast. Skips exact duplicates.
                                        setNewBooking(prev => {
                                          const exists = (prev.addedServices || []).some(l =>
                                            (l.serviceName || '').toLowerCase() === name.toLowerCase() &&
                                            (l.modality || '').toUpperCase() === mod);
                                          if (exists) return prev;
                                          return {
                                            ...prev,
                                            addedServices: [
                                              ...(prev.addedServices || []),
                                              { serviceName: name, modality: mod, amount: Number(reg.amount) || 0, referralCutValue: Number(reg.referralCutValue) || 0 },
                                            ],
                                          };
                                        });
                                      } else {
                                        // No known price — fill the draft so the user
                                        // can set one, then use "Add to visit".
                                        setNewBooking(prev => ({ ...prev, service: name }));
                                      }
                                    }}
                                    title={reg ? 'Add this service to the visit' : 'Fill in to set a price'}
                                    style={{ padding: '5px 11px', borderRadius: '20px', border: '1px solid #dbeafe', background: '#f0f7ff', color: '#0f52ba', fontSize: '10px', fontWeight: 800, cursor: 'pointer' }}
                                  >
                                    {reg ? '+ ' : ''}{name}{reg ? ` · ₹${(reg.amount || 0).toLocaleString()}` : ''}
                                  </button>
                                );
                              })}
                            </div>
                          );
                        })()}

                        {/* Service Suggestions Dropdown */}
                        {newBooking.service.length > 0 && serviceRegistry.some(s =>
                          s.modality === newBooking.modality && 
                          s.serviceName.toLowerCase().includes(newBooking.service.toLowerCase()) && 
                          s.serviceName !== newBooking.service
                        ) && (
                          <div style={{ 
                            position: 'absolute', top: '100%', left: 0, right: 0, 
                            background: 'white', border: '1px solid #e2e8f0', borderRadius: '12px', 
                            boxShadow: '0 10px 30px rgba(0,0,0,0.1)', zIndex: 100, 
                            maxHeight: '160px', overflowY: 'auto', marginTop: '4px' 
                          }}>
                            <div style={{ padding: '8px 12px', background: '#f8f9fa', borderBottom: '1px solid #eee', fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '1px' }}>
                              MATCHING SERVICES IN {newBooking.modality}
                            </div>
                            {serviceRegistry
                              .filter(s => s.modality === newBooking.modality && s.serviceName.toLowerCase().includes(newBooking.service.toLowerCase()))
                              .map(s => (
                                <div 
                                  key={s.id}
                                  onClick={() => setNewBooking({
                                    ...newBooking, 
                                    service: s.serviceName,
                                    amount: s.amount,
                                    referralCutValue: s.referralCutValue || 0
                                  })}
                                  style={{ padding: '10px 15px', borderBottom: '1px solid #f8fafc', cursor: 'pointer', transition: 'background 0.2s' }}
                                  onMouseOver={e => e.currentTarget.style.background = '#f0f4ff'}
                                  onMouseOut={e => e.currentTarget.style.background = 'white'}
                                >
                                   <div style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b' }}>{s.serviceName}</div>
                                   <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                                     <div style={{ fontSize: '10px', color: '#0f52ba', fontWeight: 950 }}>₹{(s.amount || 0).toLocaleString()}</div>
                                     {s.referralCutValue > 0 && (
                                       <div style={{ fontSize: '9px', color: '#e67e22', fontWeight: 900, background: '#fff7ed', padding: '2px 6px', borderRadius: '4px', border: '1px solid #ffedd5' }}>
                                         INCENTIVE: ₹{(s.referralCutValue || 0).toLocaleString()}
                                       </div>
                                     )}
                                   </div>
                                </div>
                              ))}
                          </div>
                        )}
                      </div>

                      <div className="form-group" style={{ marginTop: '6px', flex: 1, width: '100%', minWidth: isMobile ? 'auto' : '120px' }}>
                        <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', marginBottom: '4px', display: 'block' }}>3. PRICE (₹)</label>
                        <input
                          type="number"
                          placeholder="e.g. 500"
                          value={newBooking.amount}
                          onChange={e => setNewBooking({...newBooking, amount: e.target.value === '' ? '' : parseFloat(e.target.value)})}
                          style={{ fontSize: '13px', padding: '8px 10px', height: '36px', borderRadius: '10px', width: '100%' }}
                        />
                        {newBooking.referralCutValue > 0 && (
                          <div style={{ fontSize: '9px', fontWeight: 800, color: '#0f52ba', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <span style={{ opacity: 0.6 }}>SYSTEM REFERRAL CUT:</span>
                            <span>₹{newBooking.referralCutValue}</span>
                          </div>
                        )}
                      </div>
                      </div>

                      {/* New-service quick-add: appears only when the typed
                          service isn't in this modality's catalogue yet (incl.
                          the "no services available for this modality" case).
                          Lets the front desk save name + price + max referral so
                          it's reusable; the backend does the smart upsert. */}
                      {(() => {
                        const mod  = String(newBooking.modality || '').trim();
                        const name = String(newBooking.service || '').trim();
                        if (!mod || !name) return null;
                        const inCatalogue = serviceRegistry.some(s =>
                          String(s.modality).toUpperCase() === mod.toUpperCase() &&
                          String(s.serviceName).toLowerCase() === name.toLowerCase());
                        if (inCatalogue) return null;
                        const priced = Number(newBooking.amount) > 0;
                        return (
                          <div style={{ marginTop: '10px', padding: '12px 14px', borderRadius: '12px', border: '1px dashed #f59e0b', background: '#fffbeb' }}>
                            <div style={{ fontSize: '10px', fontWeight: 900, color: '#92400e', letterSpacing: '0.5px', marginBottom: '6px' }}>
                              NEW SERVICE — NOT IN YOUR {mod.toUpperCase()} CATALOGUE
                            </div>
                            <div style={{ fontSize: '11px', color: '#78716c', marginBottom: '10px', lineHeight: 1.5 }}>
                              Save “{name}” to reuse it and auto-fill its price next time. Set the maximum referral payout, then save.
                            </div>
                            <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                              <div style={{ flex: 1, minWidth: '130px' }}>
                                <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#92400e', marginBottom: '4px', display: 'block' }}>MAX REFERRAL (₹)</label>
                                <input
                                  type="number"
                                  min="0"
                                  value={newBooking.referralCutValue}
                                  onChange={e => setNewBooking({ ...newBooking, referralCutValue: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                                  placeholder="e.g. 100"
                                  style={{ fontSize: '13px', padding: '8px 10px', height: '36px', borderRadius: '10px', width: '100%', border: '1px solid #fde68a' }}
                                />
                              </div>
                              <button
                                type="button"
                                disabled={quickAddBusy || !priced}
                                onClick={handleQuickAddService}
                                title={priced ? 'Save this service to your catalogue' : 'Enter a price above first'}
                                style={{
                                  padding: '9px 16px', height: '36px', borderRadius: '10px', border: 'none',
                                  background: (quickAddBusy || !priced) ? '#fcd34d' : '#f59e0b',
                                  color: '#fff', fontSize: '12px', fontWeight: 900, fontFamily: 'inherit',
                                  cursor: (quickAddBusy || !priced) ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                                }}
                              >
                                {quickAddBusy ? 'Saving…' : '＋ Save to catalogue'}
                              </button>
                            </div>
                            {!priced && (
                              <div style={{ fontSize: '9px', color: '#b45309', marginTop: '6px', fontWeight: 700 }}>Enter a price in the field above to enable saving.</div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Multi-service line-item tray.
                          The inputs above represent the "current draft" service.
                          Clicking "Add another service" pushes that draft into
                          the addedServices list and clears the inputs so the
                          user can pick a different modality + service for the
                          next line. The chips below let the user see and
                          remove what's already been added. On submit, the
                          draft (if any) is appended to the addedServices list
                          and the full array is sent as `services` to the API. */}
                      {(() => {
                        const draftHasService = !!String(newBooking.service || '').trim();
                        const lines = newBooking.addedServices || [];
                        const draftAmount = draftHasService ? (Number(newBooking.amount) || 0) : 0;
                        const draftCut    = draftHasService ? (Number(newBooking.referralCutValue) || 0) : 0;
                        const linesAmount = lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
                        const linesCut    = lines.reduce((acc, l) => acc + (Number(l.referralCutValue) || 0), 0);
                        const totalAmount = linesAmount + draftAmount;
                        const totalCut    = linesCut    + draftCut;
                        const totalCount  = lines.length + (draftHasService ? 1 : 0);

                        const addCurrentDraft = () => {
                          if (!draftHasService) return;
                          setNewBooking(prev => ({
                            ...prev,
                            addedServices: [
                              ...(prev.addedServices || []),
                              {
                                serviceName:      String(prev.service || '').trim(),
                                modality:         String(prev.modality || '').trim().toUpperCase(),
                                amount:           Number(prev.amount) || 0,
                                referralCutValue: Number(prev.referralCutValue) || 0,
                              },
                            ],
                            // Clear draft inputs so the user can add the next
                            // service with a fresh modality pick.
                            service: '',
                            amount: '',
                            referralCutValue: 0,
                          }));
                        };

                        const removeLine = (idx) => {
                          setNewBooking(prev => ({
                            ...prev,
                            addedServices: (prev.addedServices || []).filter((_, i) => i !== idx),
                          }));
                        };

                        const promoteLineToDraft = (idx) => {
                          // Lets the user edit an already-added line by
                          // pulling it back into the modality + service +
                          // amount inputs above. Saves them the
                          // "remove + re-type" round trip.
                          setNewBooking(prev => {
                            const next = (prev.addedServices || []).filter((_, i) => i !== idx);
                            const line = (prev.addedServices || [])[idx];
                            if (!line) return prev;
                            return {
                              ...prev,
                              addedServices:    next,
                              modality:         line.modality || prev.modality,
                              service:          line.serviceName,
                              amount:           line.amount,
                              referralCutValue: line.referralCutValue || 0,
                            };
                          });
                        };

                        return (
                          <>
                            {/* "Add to visit" — appears ONLY when a service is in
                                progress, and as a solid primary button so it's
                                impossible to miss. Hidden otherwise to keep the
                                area uncluttered (common services are added in one
                                tap from the "Most used" chips above). */}
                            {draftHasService && (
                              <button
                                type="button"
                                onClick={addCurrentDraft}
                                style={{
                                  marginTop: '10px',
                                  width: '100%',
                                  padding: '13px',
                                  borderRadius: '12px',
                                  border: 'none',
                                  background: 'linear-gradient(135deg, #0f52ba, #1e40af)',
                                  color: 'white',
                                  fontSize: '13px', fontWeight: 900, letterSpacing: '0.3px', fontFamily: 'inherit',
                                  cursor: 'pointer',
                                  boxShadow: '0 6px 16px rgba(15,82,186,0.30)',
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                                }}
                                title="Add this service to the visit and start another"
                              >
                                <span style={{ fontSize: '17px', lineHeight: 1 }}>+</span>
                                {lines.length === 0
                                  ? 'Add this service to the visit'
                                  : 'Add another service to this visit'}
                              </button>
                            )}

                            {/* When services are already on the visit but no draft
                                is in progress, keep an obvious "add another" CTA so
                                building a multi-service visit never dead-ends after
                                the first line. It focuses the service input to start
                                the next one. */}
                            {!draftHasService && lines.length > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  const el = document.getElementById('booking-service-input');
                                  if (el) { el.focus(); el.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
                                }}
                                style={{
                                  marginTop: '10px',
                                  width: '100%',
                                  padding: '12px',
                                  borderRadius: '12px',
                                  border: '1.5px dashed #9db8e8',
                                  background: '#f5f9ff',
                                  color: '#0f52ba',
                                  fontSize: '13px', fontWeight: 900, letterSpacing: '0.3px', fontFamily: 'inherit',
                                  cursor: 'pointer',
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px',
                                }}
                                title="Add another service to this visit"
                              >
                                <span style={{ fontSize: '17px', lineHeight: 1 }}>+</span>
                                Add another service
                              </button>
                            )}

                            {(lines.length > 0 || draftHasService) && (
                              <div style={{
                                marginTop: '10px',
                                padding: '12px 12px 10px',
                                background: 'linear-gradient(180deg, #f8fbff 0%, #ffffff 100%)',
                                border: '1px solid #dbe6f7',
                                borderRadius: '12px',
                                boxShadow: '0 1px 3px rgba(15, 82, 186, 0.04)',
                              }}>
                                {/* Header — title + count chip + running total.
                                    Tighter visual hierarchy so it reads as
                                    THE tally for the whole visit, not just a
                                    quiet caption above the rows. */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '10px', fontWeight: 950, color: '#0f52ba', letterSpacing: '0.6px', textTransform: 'uppercase' }}>
                                      Services on this visit
                                    </span>
                                    <span style={{
                                      fontSize: '9px', fontWeight: 950, letterSpacing: '0.3px',
                                      color: 'white', background: '#0f52ba',
                                      padding: '2px 7px', borderRadius: '999px',
                                    }}>{totalCount}</span>
                                  </div>
                                  <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '12px', fontWeight: 950, color: '#0f172a', letterSpacing: '0.1px' }}>
                                      ₹{totalAmount.toLocaleString()}
                                    </div>
                                    {totalCut > 0 && (
                                      <div style={{ fontSize: '9px', fontWeight: 900, color: '#e67e22', marginTop: '1px' }}>
                                        Total cut · ₹{totalCut.toLocaleString()}
                                      </div>
                                    )}
                                  </div>
                                </div>

                                {/* Compact lines. Each row is a single line —
                                    modality chip + service name (with referral
                                    cut as a subtle subline if any) + price +
                                    edit/remove actions. Hover lifts the row so
                                    affordance is clear. */}
                                {lines.map((line, idx) => (
                                  <div key={idx} style={{
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                    padding: '7px 8px', borderRadius: '8px',
                                    background: 'white', border: '1px solid #e9eef7',
                                    marginBottom: '4px',
                                  }}>
                                    <span style={{
                                      flexShrink: 0,
                                      fontSize: '8px', fontWeight: 950, letterSpacing: '0.4px',
                                      color: '#0f52ba',
                                      background: '#eff6ff',
                                      padding: '3px 6px',
                                      borderRadius: '5px',
                                      border: '1px solid #dbeafe',
                                    }}>{line.modality || 'OT'}</span>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {line.serviceName}
                                      </div>
                                      {Number(line.referralCutValue) > 0 && (
                                        <div style={{ fontSize: '8.5px', fontWeight: 800, color: '#e67e22', marginTop: '1px' }}>
                                          Referral cut · ₹{Number(line.referralCutValue).toLocaleString()}
                                        </div>
                                      )}
                                    </div>
                                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                      <div style={{ fontSize: '11px', fontWeight: 900, color: '#0f172a' }}>
                                        ₹{Number(line.amount || 0).toLocaleString()}
                                      </div>
                                    </div>
                                    <div style={{ display: 'inline-flex', gap: '4px', flexShrink: 0 }}>
                                      <button
                                        type="button"
                                        onClick={() => promoteLineToDraft(idx)}
                                        aria-label={`Edit ${line.serviceName}`}
                                        title="Edit this service"
                                        style={{
                                          width: '22px', height: '22px', borderRadius: '6px',
                                          background: 'white', border: '1px solid #e2e8f0',
                                          color: '#64748b', cursor: 'pointer', fontSize: '11px',
                                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                          fontFamily: 'inherit',
                                        }}
                                      >✎</button>
                                      <button
                                        type="button"
                                        onClick={() => removeLine(idx)}
                                        aria-label={`Remove ${line.serviceName}`}
                                        title="Remove this service"
                                        style={{
                                          width: '22px', height: '22px', borderRadius: '6px',
                                          background: 'white', border: '1px solid #e2e8f0',
                                          color: '#64748b', cursor: 'pointer', fontSize: '11px',
                                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                          fontFamily: 'inherit',
                                        }}
                                      >✕</button>
                                    </div>
                                  </div>
                                ))}

                                {/* Draft preview — slightly indented + dashed
                                    border so the user sees it as "what will
                                    be added if I commit", distinct from the
                                    saved rows. */}
                                {draftHasService && (
                                  <div style={{
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                    padding: '7px 8px', borderRadius: '8px',
                                    background: '#eff6ff', border: '1px dashed #93c5fd',
                                    marginTop: lines.length > 0 ? '2px' : '0',
                                  }}>
                                    <span style={{
                                      flexShrink: 0,
                                      fontSize: '8px', fontWeight: 950, letterSpacing: '0.4px',
                                      color: '#0f52ba',
                                      background: 'white',
                                      padding: '3px 6px',
                                      borderRadius: '5px',
                                      border: '1px solid #dbeafe',
                                    }}>{(newBooking.modality || 'OT').toUpperCase()}</span>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: '11.5px', fontWeight: 800, color: '#1e293b', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {newBooking.service} <span style={{ opacity: 0.6, fontSize: '9px', fontWeight: 700 }}>· draft</span>
                                      </div>
                                      {Number(newBooking.referralCutValue) > 0 && (
                                        <div style={{ fontSize: '8.5px', fontWeight: 800, color: '#e67e22', marginTop: '1px' }}>
                                          Referral cut · ₹{Number(newBooking.referralCutValue).toLocaleString()}
                                        </div>
                                      )}
                                    </div>
                                    <div style={{ fontSize: '11px', fontWeight: 900, color: '#0f172a', flexShrink: 0 }}>
                                      ₹{Number(newBooking.amount || 0).toLocaleString()}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </>
                        );
                      })()}

                      <div className="form-group" style={{ marginTop: '8px' }}>
                        <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', marginBottom: '4px', display: 'block' }}>4. NOTES (OPTIONAL)</label>
                        <textarea rows="1" placeholder="Clinical notes..." style={{ width: '100%', padding: '8px 10px', borderRadius: '10px', border: '1px solid #dee2e6', fontSize: '12px', resize: 'vertical' }} value={newBooking.notes} onChange={e => setNewBooking({...newBooking, notes: e.target.value})} />
                      </div>
                    </div>
                  </div>

                  {/* Right Column: Execution Schedule & Specialist — narrower. */}
                  <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ background: 'white', padding: '12px 14px', borderRadius: '14px', border: '2px dashed #dde5f5' }}>
                      <div style={{ marginBottom: '6px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                          <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', margin: 0 }}>5. APPOINTMENT DATE <span style={{ color: '#e74c3c' }}>*</span></label>
                          <button 
                            onClick={(e) => {
                              e.preventDefault();
                              if (pinnedDate === newBooking.date) {
                                setPinnedDate(null);
                                localStorage.removeItem('pinnedBookingDate');
                              } else {
                                setPinnedDate(newBooking.date);
                                localStorage.setItem('pinnedBookingDate', newBooking.date);
                              }
                            }}
                            style={{
                              background: pinnedDate === newBooking.date ? '#fef3c7' : 'transparent',
                              border: `1px solid ${pinnedDate === newBooking.date ? '#f59e0b' : '#e2e8f0'}`,
                              color: pinnedDate === newBooking.date ? '#d97706' : '#94a3b8',
                              padding: '2px 6px',
                              borderRadius: '4px',
                              fontSize: '8px',
                              fontWeight: 900,
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '4px',
                              transition: 'all 0.2s'
                            }}
                            title="Pin this date to use it as the default for back-to-back bookings"
                          >
                            {pinnedDate === newBooking.date ? '📌 PINNED' : '📍 PIN DATE'}
                          </button>
                        </div>
                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap', marginBottom: '8px' }}>
                          {[-2, -1, 0, 1, 2, 3].map(offset => {
                            const d = new Date();
                            d.setDate(d.getDate() + offset);
                            const dateStr = d.toLocaleDateString('en-CA');
                            let label = '';
                            if (offset === 0) label = 'TODAY';
                            else if (offset === 1) label = 'TOMORROW';
                            else if (offset === -1) label = 'YESTERDAY';
                            else if (offset === -2) label = 'DAY BEFORE';
                            else label = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric' }).toUpperCase();
                            
                            const isActive = newBooking.date === dateStr;
                            return (
                              <button
                                key={dateStr}
                                onClick={() => setNewBooking({...newBooking, date: dateStr})}
                                style={{
                                  padding: '4px 8px',
                                  borderRadius: '6px',
                                  fontSize: '9px',
                                  fontWeight: 900,
                                  border: '1px solid',
                                  borderColor: isActive ? '#0f52ba' : '#e2e8f0',
                                  background: isActive ? '#0f52ba' : 'white',
                                  color: isActive ? 'white' : '#64748b',
                                  cursor: 'pointer',
                                  transition: 'all 0.2s',
                                  boxShadow: isActive ? '0 4px 12px rgba(15, 82, 186, 0.2)' : 'none'
                                }}
                              >
                                {label}
                              </button>
                            );
                          })}
                          <div style={{ position: 'relative' }}>
                            <button
                              onClick={() => document.getElementById('custom-date-trigger').showPicker()}
                              style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                fontSize: '9px',
                                fontWeight: 900,
                                border: '1px solid #e2e8f0',
                                background: 'white',
                                color: '#64748b',
                                cursor: 'pointer'
                              }}
                            >
                              CUSTOM...
                            </button>
                            <input 
                              id="custom-date-trigger"
                              type="date" 
                              style={{ position: 'absolute', opacity: 0, pointerEvents: 'none', top: 0, left: 0, width: 1, height: 1 }}
                              value={newBooking.date}
                              onChange={e => setNewBooking({...newBooking, date: e.target.value})}
                            />
                          </div>
                        </div>
                        
                        {/* Show specific custom date if selected and not in quick chips */}
                        {![-2, -1, 0, 1, 2, 3].some(offset => {
                          const d = new Date();
                          d.setDate(d.getDate() + offset);
                          return d.toLocaleDateString('en-CA') === newBooking.date;
                        }) && (
                          <div style={{ 
                            display: 'flex', alignItems: 'center', gap: '6px', 
                            background: '#f8fafc', padding: '4px 8px', borderRadius: '6px', 
                            border: '1px solid #e2e8f0', width: 'fit-content'
                          }}>
                            <span style={{ fontSize: '8px', fontWeight: 950, color: '#0f52ba' }}>SELECTED: {newBooking.date}</span>
                            <button 
                              onClick={() => setNewBooking({...newBooking, date: getTodayString()})}
                              style={{ border: 'none', background: 'none', color: '#ef4444', fontSize: '9px', fontWeight: 900, cursor: 'pointer' }}
                            >RESET</button>
                          </div>
                        )}
                      </div>

                      <div style={{ marginTop: '8px', marginBottom: '4px' }}>
                        <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', display: 'block', marginBottom: '4px' }}>6. ASSIGN SPECIALIST <span style={{ color: '#e74c3c' }}>*</span></label>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '6px' }}>
                          {doctors.map((d, idx) => (
                            <div key={`${d}_${idx}`} className={`modality-card ${newBooking.doctor === d ? 'active' : ''}`}
                              style={{ padding: '6px', position: 'relative', flexDirection: 'row', justifyContent: 'flex-start', gap: '6px', minHeight: 'auto' }}
                              onClick={() => setNewBooking({...newBooking, doctor: d})}
                            >
                              <div style={{
                                width: '20px', height: '20px', borderRadius: '6px',
                                background: newBooking.doctor === d ? 'rgba(255,255,255,0.2)' : '#e8f0fe',
                                display: 'flex', alignItems: 'center', justifyContent: 'center',
                                fontWeight: 900, fontSize: '9px', color: newBooking.doctor === d ? 'white' : '#0f52ba', flexShrink: 0,
                              }}>
                                {d.includes('.') ? d.split('. ')[1]?.charAt(0) || d.charAt(0) : d.charAt(0)}
                              </div>
                              <div style={{ textAlign: 'left' }}>
                                <div style={{ fontWeight: 800, fontSize: '10px', color: newBooking.doctor === d ? 'white' : '#1a1a2e' }}>{d}</div>
                              </div>
                              {newBooking.doctor === d && <span style={{ position: 'absolute', top: '4px', right: '4px', fontSize: '8px', fontWeight: 950, color: 'white' }}>SELECTED</span>}
                            </div>
                          ))}
                        </div>
                      </div>

                      {/* ── 7. Appointment Priority — sits below the specialist.
                          Auto-set to Routine; each level fills with its own
                          colour when chosen so the urgency reads instantly, and
                          the default carries an "AUTO" tag so the user can see it
                          was pre-selected for them. ── */}
                      <div style={{ marginTop: '10px', marginBottom: '4px' }}>
                        <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#888', display: 'block', marginBottom: '5px' }}>
                          7. APPOINTMENT PRIORITY
                        </label>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                          {[
                            { id: 'STAT',    label: 'Emergency', desc: 'See immediately', color: '#dc2626' },
                            { id: 'URGENT',  label: 'Urgent',    desc: 'Same day',        color: '#d97706' },
                            { id: 'ROUTINE', label: 'Routine',   desc: 'Standard',        color: '#16a34a' },
                          ].map(opt => {
                            const active = (newBooking.priority || 'ROUTINE') === opt.id;
                            const isDefault = opt.id === 'ROUTINE';
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setNewBooking({ ...newBooking, priority: opt.id })}
                                style={{
                                  position: 'relative',
                                  padding: '10px 6px', borderRadius: '12px', cursor: 'pointer',
                                  border: `2px solid ${active ? opt.color : '#e5e7eb'}`,
                                  background: active ? opt.color : 'white',
                                  color: active ? 'white' : opt.color,
                                  fontWeight: 900, fontSize: '11px',
                                  display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px',
                                  boxShadow: active ? `0 6px 16px ${opt.color}40` : 'none',
                                  transition: 'all 0.15s',
                                }}
                              >
                                <span style={{ letterSpacing: '0.4px' }}>{opt.label}</span>
                                <span style={{ fontSize: '8px', fontWeight: 700, opacity: 0.85 }}>{opt.desc}</span>
                                {active && isDefault && (
                                  <span style={{ position: 'absolute', top: '-7px', right: '-4px', background: '#0f172a', color: 'white', fontSize: '7px', fontWeight: 900, padding: '2px 6px', borderRadius: '8px', letterSpacing: '0.3px' }}>AUTO</span>
                                )}
                              </button>
                            );
                          })}
                        </div>
                        <div style={{ fontSize: '8px', color: '#94a3b8', fontWeight: 700, marginTop: '5px' }}>
                          Automatically set to Routine. Choose Urgent or Emergency only if the case needs faster handling.
                        </div>
                      </div>
                    </div>

                    {(() => {
                      // Multi-service summary. Lists every service line
                      // (including the live draft) so the receptionist
                      // can verify the whole visit before deploying it.
                      // Totals at the bottom roll up bill + referral cut.
                      // Single-service visits still read naturally - one
                      // row plus the same totals row.
                      const _draftHasService = !!String(newBooking.service || '').trim();
                      const _draftAmount = _draftHasService ? (Number(newBooking.amount) || 0) : 0;
                      const _draftCut    = _draftHasService ? (Number(newBooking.referralCutValue) || 0) : 0;
                      const _linesAmount = (newBooking.addedServices || []).reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
                      const _linesCut    = (newBooking.addedServices || []).reduce((acc, l) => acc + (Number(l.referralCutValue) || 0), 0);
                      const _totalAmount = _linesAmount + _draftAmount;
                      const _totalCut    = _linesCut    + _draftCut;
                      const _summaryLines = [
                        ...(newBooking.addedServices || []),
                        ...(_draftHasService ? [{
                          serviceName:      String(newBooking.service || '').trim(),
                          modality:         String(newBooking.modality || '').trim().toUpperCase(),
                          amount:           _draftAmount,
                          referralCutValue: _draftCut,
                        }] : []),
                      ];
                      return (
                        <div style={{
                          background: '#f0f4ff', padding: '12px 14px', borderRadius: '12px',
                          border: '1px solid #dde5f5', marginTop: '0px',
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                            <div style={{ fontSize: '8px', fontWeight: 950, color: '#0f52ba', textTransform: 'uppercase', letterSpacing: '1.2px' }}>
                              Booking Summary
                            </div>
                            {_summaryLines.length > 1 && (
                              <span style={{
                                fontSize: '8px', fontWeight: 950, letterSpacing: '0.3px',
                                color: 'white', background: '#0f52ba',
                                padding: '2px 7px', borderRadius: '999px',
                              }}>{_summaryLines.length} services</span>
                            )}
                          </div>

                          {/* Patient + Specialist + Date + Priority. Sets
                              the who / when context above the bill block. */}
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                            <div>
                              <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>PATIENT</span>
                              <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#1a1a2e' }}>
                                {newPatient.name || patients.find(p => p.id === newBooking.patientId)?.name || '-'}
                              </div>
                            </div>
                            <div>
                              <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>SPECIALIST</span>
                              <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#1a1a2e' }}>
                                {newBooking.doctor || 'Unassigned'}
                              </div>
                            </div>
                            <div>
                              <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>SCHEDULED DATE</span>
                              <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#0f52ba' }}>
                                {newBooking.date}
                              </div>
                            </div>
                            <div>
                              <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>PRIORITY</span>
                              <div style={{
                                fontWeight: 900, fontSize: '10.5px',
                                color: newBooking.priority === 'STAT' ? '#dc2626'
                                     : newBooking.priority === 'URGENT' ? '#d97706'
                                     : '#1a1a2e',
                              }}>
                                {newBooking.priority || 'ROUTINE'}
                              </div>
                            </div>
                          </div>

                          {/* Services block - one row per line, then a
                              gradient total row that rolls up the bill
                              and the referral cut. */}
                          <div>
                            <div style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px', marginBottom: '6px' }}>
                              SERVICES & BILLING
                            </div>
                            {_summaryLines.length === 0 ? (
                              <div style={{ fontSize: '10px', color: '#94a3b8', fontStyle: 'italic', padding: '6px 0' }}>
                                No services added yet.
                              </div>
                            ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                {_summaryLines.map((line, idx) => (
                                  <div key={idx} style={{
                                    display: 'flex', alignItems: 'center', gap: '8px',
                                    padding: '6px 8px', borderRadius: '8px',
                                    background: 'white', border: '1px solid #e9eef7',
                                  }}>
                                    <span style={{
                                      flexShrink: 0,
                                      fontSize: '8px', fontWeight: 950, letterSpacing: '0.4px',
                                      color: '#0f52ba',
                                      background: '#eff6ff',
                                      padding: '2px 6px', borderRadius: '5px',
                                      border: '1px solid #dbeafe',
                                    }}>{line.modality || 'OT'}</span>
                                    <div style={{ flex: 1, minWidth: 0 }}>
                                      <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1a1a2e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {line.serviceName}
                                      </div>
                                      {Number(line.referralCutValue) > 0 && (
                                        <div style={{ fontSize: '8px', fontWeight: 800, color: '#e67e22', marginTop: '1px' }}>
                                          {`Referral cut · ₹${Number(line.referralCutValue).toLocaleString()}`}
                                        </div>
                                      )}
                                    </div>
                                    <div style={{ fontSize: '11px', fontWeight: 900, color: '#0f52ba', flexShrink: 0 }}>
                                      {`₹${Number(line.amount || 0).toLocaleString()}`}
                                    </div>
                                  </div>
                                ))}

                                {/* Totals row - gradient so it visually
                                    closes the bill, not just another
                                    service row. Total referral cut sits
                                    under the total bill in a gold tint. */}
                                <div style={{
                                  display: 'flex', alignItems: 'center', gap: '10px',
                                  padding: '8px 10px', borderRadius: '8px',
                                  background: 'linear-gradient(135deg, #0f52ba 0%, #1e3a8a 100%)',
                                  color: 'white',
                                  marginTop: '2px',
                                }}>
                                  <div style={{ flex: 1, fontSize: '9px', fontWeight: 950, letterSpacing: '0.6px', textTransform: 'uppercase', opacity: 0.85 }}>
                                    Total bill
                                  </div>
                                  <div style={{ textAlign: 'right' }}>
                                    <div style={{ fontSize: '13px', fontWeight: 950, letterSpacing: '0.1px' }}>
                                      {`₹${_totalAmount.toLocaleString()}`}
                                    </div>
                                    {_totalCut > 0 && (
                                      <div style={{ fontSize: '8.5px', fontWeight: 900, color: '#fcd34d', marginTop: '1px', letterSpacing: '0.3px' }}>
                                        {`Total referral cut · ₹${_totalCut.toLocaleString()}`}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    <div className="drawer-footer" style={{
                      marginTop: '0px',
                      paddingTop: '10px',
                      gap: isMobile ? '8px' : undefined,
                    }}>
                      <button
                        className="btn-logout"
                        style={{
                          padding: isMobile ? '10px 12px' : '10px 16px',
                          borderRadius: '10px',
                          fontWeight: 800,
                          fontSize: isMobile ? '11px' : '12px',
                          whiteSpace: 'nowrap',
                        }}
                        onClick={() => setBookingStep(1)}
                      >{'\u2190'} Back</button>
                      <button
                        className="gamified-btn"
                        style={{
                          flex: 1,
                          padding: isMobile ? '10px 12px' : '10px 16px',
                          borderRadius: '10px',
                          fontSize: isMobile ? '11px' : '12px',
                          fontWeight: 950,
                          letterSpacing: isMobile ? '0.3px' : 'normal',
                          background: 'linear-gradient(90deg, #0f52ba, #00f2fe)',
                          color: 'white', border: 'none', cursor: 'pointer',
                          boxShadow: '0 4px 12px rgba(15, 82, 186, 0.2)',
                          opacity: (!newBooking.patientId || (!newBooking.service && (newBooking.addedServices || []).length === 0) || !newBooking.doctor || !String(newPatient.referredBy || '').trim() || isSupportedDoctorMissing) ? 0.7 : 1,
                          whiteSpace: 'nowrap',
                        }}
                        disabled={
                          !newBooking.patientId ||
                          // Either a draft service is in the inputs OR there's
                          // at least one committed line in the visit tray.
                          (!newBooking.service && (newBooking.addedServices || []).length === 0) ||
                          !newBooking.doctor ||
                          // Referred By is mandatory (use the Self / walk-in button
                          // when there is no external referrer).
                          !String(newPatient.referredBy || '').trim() ||
                          // Agent referral needs its supporting doctor filled.
                          isSupportedDoctorMissing
                        }
                        onClick={handleBookAppointment}
                      >
                        {isMobile ? '🚀 BOOK' : '🚀 BOOK APPOINTMENT'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    );

    if (isAddPatientOpen) return (
      <div className="drawer-overlay">
        <div className="drawer-content" onClick={e => e.stopPropagation()}>
          <div className="drawer-header">
            <h2>Add New Patient</h2>
            <button className="btn-close" onClick={() => setIsAddPatientOpen(false)}>✕</button>
          </div>
          <div className="drawer-body">
            <form onSubmit={handleAddPatient}>
              <div className="form-group"><label>Full Name</label><input type="text" required value={newPatient.name} onChange={e => setNewPatient({...newPatient, name: e.target.value})} /></div>
              <div className="form-group"><label>Mobile Number</label><input type="tel" required value={newPatient.mobile} onChange={e => setNewPatient({...newPatient, mobile: e.target.value})} /></div>
              {duplicatePatient && (
                <div className="duplicate-info" style={{ background: '#fef2f2', border: '1px solid #fecaca', padding: '15px', borderRadius: '12px', marginTop: '10px' }}>
                  <h4 style={{ color: '#b91c1c', margin: '0 0 5px 0', fontSize: '14px', fontWeight: 900 }}>DUPLICATE FOUND</h4>
                  <p>Patient <strong>{duplicatePatient.name}</strong> exists with this mobile.</p>
                  <div style={{ marginTop: '10px', display: 'flex', gap: '8px' }}>
                    <button type="button" className="btn-primary" style={{ fontSize: '12px' }} onClick={() => { setNewBooking({...newBooking, patientId: duplicatePatient.id}); setIsAddPatientOpen(false); }}>Use Existing</button>
                    <button type="button" className="btn-logout" style={{ fontSize: '12px' }} onClick={() => setDuplicatePatient(null)}>Continue New</button>
                  </div>
                </div>
              )}
              <div style={{ display: 'flex', gap: '10px' }}>
                <div className="form-group" style={{ flex: 1 }}><label>Age / DOB</label><input type="text" placeholder="e.g. 25" value={newPatient.age} onChange={e => setNewPatient({...newPatient, age: e.target.value})} /></div>
                <div className="form-group" style={{ flex: 1 }}><label>Gender</label><select value={newPatient.gender} onChange={e => setNewPatient({...newPatient, gender: e.target.value})}><option>Male</option><option>Female</option><option>Other</option></select></div>
              </div>
              <div className="form-group"><label>Address</label><input type="text" value={newPatient.address} onChange={e => setNewPatient({...newPatient, address: e.target.value})} /></div>
              <div className="form-group"><label>Referred By</label><input type="text" value={newPatient.referredBy} onChange={e => setNewPatient({...newPatient, referredBy: e.target.value})} /></div>
              <div className="drawer-footer">
                <button type="button" className="btn-logout" onClick={() => setIsAddPatientOpen(false)}>Cancel</button>
                <button type="submit" className="btn-primary">Add Patient</button>
              </div>
            </form>
          </div>
        </div>
      </div>
    );

    return null;
  };

  // ============================================================
  //  NATIVE ANDROID MOBILE EDITING ACTIVITY
  // ============================================================
  const renderMobileAndroidEditing = () => {
    if (!editingAppointment) return null;

    const quickAges = [
      { label: '👶 15D', val: '15', unit: 'D' }, { label: '👶 6M', val: '6', unit: 'M' }, { label: '🧒 5Y', val: '5', unit: 'Y' },
      { label: '👨 20Y', val: '20', unit: 'Y' }, { label: '👨 25Y', val: '25', unit: 'Y' }, { label: '👨 30Y', val: '30', unit: 'Y' },
      { label: '👨 35Y', val: '35', unit: 'Y' }, { label: '👨 40Y', val: '40', unit: 'Y' }, { label: '👨 50Y', val: '50', unit: 'Y' },
      { label: '🧓 60Y', val: '60', unit: 'Y' }, { label: '🧓 70Y', val: '70', unit: 'Y' }
    ];
    const quickRefs = (referrers || []).slice(0, 5);

    const draftHasService = !!String(editingAppointment.service || '').trim();
    const lines = editServices || [];
    const _draftAmount = draftHasService ? (Number(editingAppointment.amount) || 0) : 0;
    const _draftCut    = draftHasService ? (Number(editingAppointment.referralCutValue) || 0) : 0;
    const _linesAmount = lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
    const _linesCut    = lines.reduce((acc, l) => acc + (Number(l.referralCutValue) || 0), 0);
    const _totalAmount = _linesAmount + _draftAmount;
    const _totalCut    = _linesCut    + _draftCut;

    const addCurrentDraft = () => {
      if (!draftHasService) return;
      const norm = (s) => String(s ?? '').trim().toLowerCase();
      const draftKey = `${norm(editingAppointment.modality)}|${norm(editingAppointment.service)}`;
      if ((editServices || []).some(l => `${norm(l.modality)}|${norm(l.serviceName)}` === draftKey)) {
        showNotif('warning', 'SERVICE ALREADY ADDED', 'This modality & service is already on the visit. Pick a different service, or rename it to tell them apart.');
        return;
      }
      setEditServices(prev => [
        ...prev,
        {
          id:               editingAppointment._primaryServiceId || null,
          serviceName:      String(editingAppointment.service || '').trim(),
          modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
          amount:           Number(editingAppointment.amount) || 0,
          referralCutValue: Number(editingAppointment.referralCutValue) || 0,
        },
      ]);
      setEditingAppointment(prev => ({
        ...prev,
        service: '',
        amount: 0,
        referralCutValue: 0,
        _primaryServiceId: null,
      }));
    };

    const editLine = (idx) => {
      const line = editServices[idx];
      const currentDraft = draftHasService ? {
        id:               editingAppointment._primaryServiceId || null,
        serviceName:      String(editingAppointment.service || '').trim(),
        modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
        amount:           Number(editingAppointment.amount) || 0,
        referralCutValue: Number(editingAppointment.referralCutValue) || 0,
      } : null;

      setEditServices(prev => {
        const copy = [...prev];
        copy.splice(idx, 1);
        if (currentDraft) copy.push(currentDraft);
        return copy;
      });
      
      setEditingAppointment(prev => ({
        ...prev,
        service: line.serviceName,
        modality: line.modality,
        amount: line.amount,
        referralCutValue: line.referralCutValue,
        _primaryServiceId: line.id
      }));
    };

    const removeLine = (idx) => {
      setEditServices(prev => prev.filter((_, i) => i !== idx));
    };

    const removePrimary = () => {
      const list = editServices || [];
      if (list.length > 0) {
        const [next, ...remaining] = list;
        setEditingAppointment(p => ({
          ...p,
          modality:         next.modality || p.modality,
          service:          next.serviceName || '',
          amount:           Number(next.amount) || 0,
          referralCutValue: Number(next.referralCutValue) || 0,
          _primaryServiceId: next.id || null,
        }));
        setEditServices(remaining);
      } else {
        setEditingAppointment(p => ({ ...p, service: '', amount: 0, referralCutValue: 0, _primaryServiceId: null }));
      }
    };

    return (
      <div className="android-booking-activity">
        {/* Top App Bar */}
        <div className="android-booking-topbar">
          <button
            type="button"
            className="android-booking-back-btn"
            onClick={() => { setIsEditingOpen(false); setEditServices([]); }}
            title="Close"
          >✕</button>
          <div className="android-booking-title-area">
            <div className="android-booking-title">Modify Appointment</div>
            <div className="android-booking-subtitle">
              ID: {editingAppointment.id || editingAppointment.displayId || editingAppointment.appointmentId} • 1-Tap Editing
            </div>
          </div>
          <span className={`android-sync-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? '🟢 LIVE' : '📴 OFFLINE'}
          </span>
        </div>

        {/* Scrollable Content Body */}
        <div className="android-booking-body">
          {/* Card 1: Patient Demographics */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">👤 PATIENT DEMOGRAPHICS</span>
            </div>
            <div className="android-form-group">
              <label className="android-label">FULL NAME <span style={{ color: '#e74c3c' }}>*</span></label>
              <input
                type="text"
                placeholder="e.g. Michael Thorne"
                className="android-input"
                value={editingAppointment.patientName || ''}
                onChange={e => setEditingAppointment({ ...editingAppointment, patientName: e.target.value })}
              />
            </div>

            {/* Row 1: Age */}
            <div className="android-form-group" style={{ marginTop: '4px' }}>
              <label className="android-label">AGE <span style={{ color: '#e74c3c' }}>*</span></label>
              <div style={{ display: 'flex', gap: '8px', marginBottom: '8px' }}>
                <input
                  type="number"
                  placeholder="Age"
                  className="android-input"
                  style={{ flex: 1 }}
                  value={editingAppointment.patientAgeValue || ''}
                  onChange={e => setEditingAppointment({ ...editingAppointment, patientAgeValue: e.target.value })}
                />
                <div style={{ display: 'flex', gap: '4px' }}>
                  {['Y', 'M', 'D'].map(u => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => setEditingAppointment({ ...editingAppointment, patientAgeUnit: u })}
                      style={{
                        padding: '0 14px',
                        borderRadius: '12px',
                        border: '1.5px solid #0f52ba',
                        background: editingAppointment.patientAgeUnit === u ? '#0f52ba' : 'white',
                        color: editingAppointment.patientAgeUnit === u ? 'white' : '#0f52ba',
                        fontWeight: 900,
                        fontSize: '13px',
                        cursor: 'pointer'
                      }}
                    >{u}</button>
                  ))}
                </div>
              </div>
              <div className="android-quick-tray">
                {quickAges.map(qa => (
                  <button
                    key={qa.label}
                    type="button"
                    className="android-quick-chip"
                    onClick={() => setEditingAppointment({ ...editingAppointment, patientAgeValue: qa.val, patientAgeUnit: qa.unit })}
                  >{qa.label}</button>
                ))}
              </div>
            </div>

            {/* Row 2: Gender */}
            <div className="android-form-group" style={{ marginTop: '8px' }}>
              <label className="android-label">GENDER <span style={{ color: '#e74c3c' }}>*</span></label>
              <div style={{ display: 'flex', gap: '8px' }}>
                {['Female', 'Male', 'Other'].map(g => (
                  <button
                    key={g}
                    type="button"
                    onClick={() => setEditingAppointment({ ...editingAppointment, patientGender: g })}
                    style={{
                      flex: 1,
                      padding: '12px 6px',
                      borderRadius: '12px',
                      border: '1.5px solid #0f52ba',
                      background: editingAppointment.patientGender === g ? '#0f52ba' : '#f8fafc',
                      color: editingAppointment.patientGender === g ? 'white' : '#0f52ba',
                      fontWeight: 900,
                      fontSize: '13px',
                      cursor: 'pointer'
                    }}
                  >{g === 'Female' ? '👩 Female' : g === 'Male' ? '👨 Male' : '🧑 Other'}</button>
                ))}
              </div>
            </div>

            <div className="android-form-group" style={{ marginTop: '12px' }}>
              <label className="android-label">MOBILE NUMBER <span style={{ fontSize: '11px', color: '#64748b' }}>(Optional)</span></label>
              <input
                type="tel"
                placeholder="10-digit mobile number"
                className="android-input"
                value={editingAppointment.mobile || ''}
                onChange={e => setEditingAppointment({ ...editingAppointment, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              />
            </div>
          </div>

          {/* Card 2: Contact & Discovery */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">📞 CONTACT & DISCOVERY</span>
            </div>
            <div className="android-form-group">
              <label className="android-label">
                <span>SOURCE OF INFORMATION</span>
                <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>Choose one</span>
              </label>
              <PatientSourceSelect variant="android" value={editingAppointment.sourceOfInfo || ''} onChange={v => setEditingAppointment({ ...editingAppointment, sourceOfInfo: v })} />
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '8px', marginTop: '10px' }}>
              <div className="android-form-group">
                <label className="android-label">VILLAGE</label>
                <input
                  type="text"
                  placeholder="Village"
                  className="android-input"
                  style={{ fontSize: '12px', padding: '10px 8px' }}
                  value={editingAppointment.village || ''}
                  onChange={e => setEditingAppointment({ ...editingAppointment, village: e.target.value })}
                />
              </div>
              <div className="android-form-group">
                <label className="android-label">BLOCK</label>
                <input
                  type="text"
                  placeholder="Block"
                  className="android-input"
                  style={{ fontSize: '12px', padding: '10px 8px' }}
                  value={editingAppointment.block || ''}
                  onChange={e => setEditingAppointment({ ...editingAppointment, block: e.target.value })}
                />
              </div>
              <div className="android-form-group">
                <label className="android-label">DISTRICT</label>
                <input
                  type="text"
                  placeholder="District"
                  className="android-input"
                  style={{ fontSize: '12px', padding: '10px 8px' }}
                  value={editingAppointment.district || ''}
                  onChange={e => setEditingAppointment({ ...editingAppointment, district: e.target.value })}
                />
              </div>
            </div>

            <div className="android-form-group" style={{ marginTop: '8px' }}>
              <label className="android-label">ADDRESS / RESIDENCE DATA</label>
              <input
                type="text"
                placeholder="Street, Landmark, City..."
                className="android-input"
                value={editingAppointment.address || ''}
                onChange={e => setEditingAppointment({ ...editingAppointment, address: e.target.value })}
              />
            </div>
          </div>

          {/* Card 3: Referring Doctor */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">⚡ REFERRING DOCTOR / CLINIC</span>
              <button
                type="button"
                onClick={() => {
                  setEditingAppointment(prev => ({
                    ...prev,
                    referredBy: 'Self',
                    referrerId: null,
                    referrerIsDoctor: false,
                    referrerSupportedByDoctor: ownerDetails?.name || '',
                  }));
                  setReferrers([]);
                }}
                style={{
                  background: (editingAppointment.referredBy || '').trim().toLowerCase() === 'self' ? '#0f52ba' : '#f0f7ff',
                  color: (editingAppointment.referredBy || '').trim().toLowerCase() === 'self' ? 'white' : '#0f52ba',
                  border: '1.5px solid #0f52ba',
                  padding: '5px 12px',
                  borderRadius: '12px',
                  fontSize: '11px',
                  fontWeight: 900,
                  cursor: 'pointer'
                }}
              >🚶 SELF / WALK-IN</button>
            </div>

            {quickRefs.length > 0 && (
              <div className="android-form-group">
                <label className="android-label">
                  <span>QUICK PICK REFERRERS</span>
                  <span className="android-label-hint">1-Tap Select</span>
                </label>
                <div className="android-quick-tray">
                  {quickRefs.map(qr => {
                    const isSel = editingAppointment.referredBy === qr.name;
                    return (
                      <button
                        key={qr.referrerId || qr.name}
                        type="button"
                        className={`android-quick-chip ${isSel ? 'selected' : ''}`}
                        onClick={() => setEditingAppointment({ ...editingAppointment, referredBy: qr.name, referrerId: qr.referrerId || null })}
                      >👨‍⚕️ {qr.name}</button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="android-form-group" style={{ marginTop: '6px', position: 'relative' }}>
              <label className="android-label">
                <span>SEARCH OR TYPE REFERRER</span>
                <span style={{ fontSize: '11px', color: '#0f52ba', fontWeight: 700 }}>Auto-adds on save</span>
              </label>
              <input
                type="text"
                placeholder="Search existing or type new doctor name..."
                className="android-input"
                value={editingAppointment.referredBy || ''}
                onChange={e => {
                  const val = e.target.value;
                  setEditingAppointment({ ...editingAppointment, referredBy: val, referrerId: null });
                  if (val.trim().length > 1) searchReferrers(val);
                  else setReferrers([]);
                }}
              />
              {/* Typeahead match suggestions */}
              {(() => {
                if (editingAppointment.referrerId) return null;
                const q = (editingAppointment.referredBy || '').trim().toLowerCase();
                if (q.length < 1) return null;
                const matches = (referrers || []).filter(r => (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q).slice(0, 5);
                if (matches.length === 0) return null;
                return (
                  <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', borderRadius: '12px', border: '1.5px solid #0f52ba', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', zIndex: 100, maxHeight: '180px', overflowY: 'auto', marginTop: '4px' }}>
                    {matches.map((s, i) => (
                      <div
                        key={s.referrerId || i}
                        onClick={() => {
                          setEditingAppointment(prev => ({
                            ...prev,
                            referredBy: s.name,
                            referrerId: s.referrerId || s.id,
                            referrerContact: s.contact || prev.referrerContact || '',
                            referrerIsDoctor: s.isDoctor !== false,
                            referrerEmail: s.email || '',
                            referrerSpecialty: s.specialty || '',
                            referrerDegree: s.degree || '',
                            referrerAddress: s.address || '',
                            referrerSupportedByDoctor: s.isDoctor === false ? (s.supportedByDoctor || ownerDetails?.name || '') : '',
                          }));
                          setReferrers([]);
                        }}
                        style={{ padding: '10px 14px', borderBottom: '1px solid #f1f5f9', fontSize: '13px', fontWeight: 800, color: '#0f172a', cursor: 'pointer' }}
                      >👨‍⚕️ {s.name} <span style={{ fontSize: '11px', color: '#64748b', fontWeight: 600 }}>• {s.contact || 'No contact'}</span></div>
                    ))}
                  </div>
                );
              })()}
            </div>

            {/* New Referral Source Choice */}
            {editingAppointment.referredBy && (editingAppointment.referredBy || '').trim().toLowerCase() !== 'self' && !editingAppointment.referrerId && (() => {
              const refIsDoctor = editingAppointment.referrerIsDoctor !== false;
              return (
                <div style={{ marginTop: '12px', padding: '12px', borderRadius: '14px', background: '#f8fafc', border: '1.5px solid #cbd5e1', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ fontSize: '10px', fontWeight: 900, color: '#475569', letterSpacing: '0.5px' }}>
                    WHO IS THIS NEW REFERRAL? <span style={{ color: '#0f52ba' }}>(Select One)</span>
                  </div>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {[{ k: true, icon: '👨‍⚕️', label: 'Doctor' }, { k: false, icon: '👤', label: 'Other Person / Agent' }].map(opt => {
                      const active = refIsDoctor === opt.k;
                      return (
                        <button
                          key={String(opt.k)}
                          type="button"
                          onClick={() => setEditingAppointment({ ...editingAppointment, referrerIsDoctor: opt.k })}
                          style={{
                            flex: 1, padding: '10px 8px', borderRadius: '12px',
                            border: `2px solid ${active ? '#0f52ba' : '#cbd5e1'}`,
                            background: active ? '#eff6ff' : 'white',
                            color: active ? '#0f52ba' : '#64748b',
                            fontSize: '12px', fontWeight: 900, cursor: 'pointer',
                            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                            transition: 'all 0.15s'
                          }}
                        >
                          <span style={{ fontSize: '16px' }}>{opt.icon}</span>
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                  
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginTop: '2px' }}>
                    <input
                      type="tel"
                      placeholder="Mobile (optional)"
                      className="android-input"
                      style={{ fontSize: '12px', padding: '8px 12px' }}
                      value={editingAppointment.referrerContact || ''}
                      onChange={e => setEditingAppointment({ ...editingAppointment, referrerContact: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                    />
                    {refIsDoctor ? (
                      <input
                        type="text"
                        placeholder="Speciality (optional)"
                        className="android-input"
                        style={{ fontSize: '12px', padding: '8px 12px' }}
                        value={editingAppointment.referrerSpecialty || ''}
                        onChange={e => setEditingAppointment({ ...editingAppointment, referrerSpecialty: e.target.value })}
                      />
                    ) : (
                      <input
                        type="text"
                        placeholder="Agency / City (opt)"
                        className="android-input"
                        style={{ fontSize: '12px', padding: '8px 12px' }}
                        value={editingAppointment.referrerAddress || ''}
                        onChange={e => setEditingAppointment({ ...editingAppointment, referrerAddress: e.target.value })}
                      />
                    )}
                  </div>
                </div>
              );
            })()}

            {/* Supporting Doctor Box */}
            {editingAppointment.referredBy && (editingAppointment.referredBy || '').trim().toLowerCase() !== 'self' && editingAppointment.referrerIsDoctor === false && (
              <div style={{ marginTop: '10px', padding: '12px', borderRadius: '14px', background: '#fffbeb', border: '1.5px solid #f59e0b' }}>
                <label style={{ fontSize: '10px', fontWeight: 900, color: '#b45309', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <span>👨‍⚕️</span> SUPPORTING / ATTENDING DOCTOR <span style={{ color: '#e11d48' }}>*</span>
                </label>
                <input
                  type="text"
                  placeholder="Doctor name who gets credited..."
                  className="android-input"
                  style={{ fontSize: '13px', background: 'white', border: '1.5px solid #fbbf24' }}
                  value={editingAppointment.referrerSupportedByDoctor || ''}
                  onChange={e => setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: e.target.value })}
                />
              </div>
            )}

            {/* Selected Referrer Feedback Badge */}
            {editingAppointment.referredBy && (editingAppointment.referredBy || '').trim().toLowerCase() !== 'self' && (
              <div style={{ marginTop: '10px', padding: '12px 14px', borderRadius: '14px', background: '#f8fafc', border: '1.5px solid #cbd5e1', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', overflow: 'hidden' }}>
                  <span style={{ fontSize: '10px', fontWeight: 900, padding: '3px 8px', borderRadius: '999px', background: editingAppointment.referrerIsDoctor !== false ? '#eff6ff' : '#fef3c7', color: editingAppointment.referrerIsDoctor !== false ? '#1d4ed8' : '#b45309', flexShrink: 0 }}>
                    {editingAppointment.referrerIsDoctor !== false ? '👨‍⚕️ Doctor' : '👤 Other Person'}
                  </span>
                  <span style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{editingAppointment.referredBy}</span>
                </div>
                {!editingAppointment.referrerId && (
                  <span style={{ fontSize: '11px', color: '#0f52ba', fontWeight: 800, flexShrink: 0 }}>Auto-created on save</span>
                )}
              </div>
            )}
          </div>

          {/* Card 4: Service & Billing Details */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">🩺 SERVICE & BILLING DETAILS</span>
            </div>

            <div className="android-form-group">
              <label className="android-label">SCHEDULED DATE <span style={{ color: '#e74c3c' }}>*</span></label>
              <input
                type="date"
                required
                className="android-input"
                value={editingAppointment.dateTime ? editingAppointment.dateTime.split('T')[0] : (editingAppointment.date || '')}
                onChange={e => {
                  const newDate = e.target.value;
                  let currentTime = '12:00:00';
                  if (editingAppointment.dateTime && editingAppointment.dateTime.includes('T')) {
                    const timePart = editingAppointment.dateTime.split('T')[1];
                    currentTime = timePart.replace('Z', '');
                  }
                  setEditingAppointment({ ...editingAppointment, dateTime: `${newDate}T${currentTime}`, date: newDate });
                }}
              />
            </div>

            <div className="android-form-group" style={{ marginTop: '8px' }}>
              <label className="android-label">MODALITY <span style={{ color: '#e74c3c' }}>*</span></label>
              <select
                className="android-input"
                value={editingAppointment.modality || 'X-RAY'}
                onChange={e => setEditingAppointment({ ...editingAppointment, modality: e.target.value, service: '', amount: 0, referralCutValue: 0 })}
              >
                {MODALITIES.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            </div>

            <div className="android-form-group" style={{ marginTop: '8px', position: 'relative' }}>
              <label className="android-label">PROCEDURE / SERVICE NAME <span style={{ color: '#e74c3c' }}>*</span></label>
              <input
                type="text"
                required
                placeholder="e.g. Chest X-Ray"
                className="android-input"
                value={editingAppointment.service || ''}
                onChange={e => {
                  const val = e.target.value;
                  setEditingAppointment(prev => ({ ...prev, service: val }));
                  const match = serviceRegistry.find(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase() === val.toLowerCase());
                  if (match) {
                    setEditingAppointment(prev => ({ ...prev, amount: match.amount, referralCutValue: match.referralCutValue || 0 }));
                  }
                }}
              />
              {editingAppointment.service?.length > 0 && serviceRegistry.some(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase().includes(editingAppointment.service.toLowerCase()) && s.serviceName !== editingAppointment.service) && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1.5px solid #0f52ba', borderRadius: '12px', boxShadow: '0 10px 30px rgba(0,0,0,0.15)', zIndex: 100, maxHeight: '160px', overflowY: 'auto', marginTop: '4px' }}>
                  {serviceRegistry.filter(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase().includes(editingAppointment.service.toLowerCase())).map(s => (
                    <div
                      key={s.id}
                      onClick={() => setEditingAppointment({ ...editingAppointment, service: s.serviceName, amount: s.amount, referralCutValue: s.referralCutValue || 0 })}
                      style={{ padding: '12px 14px', borderBottom: '1px solid #f8fafc', cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}
                    >
                      <div style={{ fontSize: '13px', fontWeight: 800, color: '#0f172a' }}>{s.serviceName}</div>
                      <div style={{ fontSize: '12px', fontWeight: 900, color: '#0f52ba' }}>₹{s.amount}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="android-form-group" style={{ marginTop: '8px' }}>
              <label className="android-label">AMOUNT (₹) <span style={{ color: '#e74c3c' }}>*</span></label>
              <input
                type="number"
                required
                className="android-input"
                value={editingAppointment.amount || 0}
                onChange={e => setEditingAppointment({ ...editingAppointment, amount: parseFloat(e.target.value) || 0 })}
              />
              {editingAppointment.referralCutValue > 0 && (
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#0f52ba', marginTop: '6px' }}>
                  <span style={{ opacity: 0.6 }}>SYSTEM REFERRAL CUT: </span>₹{(editingAppointment.referralCutValue || 0).toLocaleString()}
                </div>
              )}
            </div>

            {/* New-service quick-add prompt */}
            {(() => {
              const mod  = String(editingAppointment.modality || '').trim();
              const name = String(editingAppointment.service || '').trim();
              if (!mod || !name) return null;
              const inCatalogue = serviceRegistry.some(s => String(s.modality).toUpperCase() === mod.toUpperCase() && String(s.serviceName).toLowerCase() === name.toLowerCase());
              if (inCatalogue) return null;
              const priced = Number(editingAppointment.amount) > 0;
              return (
                <div style={{ marginTop: '12px', padding: '12px', borderRadius: '12px', border: '1px dashed #f59e0b', background: '#fffbeb' }}>
                  <div style={{ fontSize: '10px', fontWeight: 900, color: '#92400e', letterSpacing: '0.5px', marginBottom: '4px' }}>
                    NEW SERVICE — NOT IN YOUR {mod.toUpperCase()} CATALOGUE
                  </div>
                  <div style={{ fontSize: '11px', color: '#78716c', marginBottom: '10px', lineHeight: 1.4 }}>
                    Save “{name}” to create its report template and reuse it later.
                  </div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <div style={{ flex: 1 }}>
                      <label style={{ fontSize: '9px', fontWeight: 800, color: '#92400e', marginBottom: '2px', display: 'block' }}>MAX REFERRAL (₹)</label>
                      <input
                        type="number"
                        min="0"
                        className="android-input"
                        style={{ padding: '8px 10px', fontSize: '12px' }}
                        value={editingAppointment.referralCutValue ?? 0}
                        onChange={e => setEditingAppointment({ ...editingAppointment, referralCutValue: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={editQuickAddBusy || !priced}
                      onClick={handleEditQuickAddService}
                      style={{
                        padding: '10px 14px', borderRadius: '10px', border: 'none',
                        background: (editQuickAddBusy || !priced) ? '#fcd34d' : '#f59e0b',
                        color: '#fff', fontSize: '12px', fontWeight: 900, cursor: (editQuickAddBusy || !priced) ? 'not-allowed' : 'pointer',
                        whiteSpace: 'nowrap', marginTop: '14px'
                      }}
                    >
                      {editQuickAddBusy ? 'Saving…' : '＋ Save to catalogue'}
                    </button>
                  </div>
                </div>
              );
            })()}

            {/* Services on this visit tray */}
            {(lines.length > 0 || draftHasService) && (
              <div style={{ marginTop: '14px', padding: '12px', background: '#f8fafc', border: '1.5px dashed #cbd5e1', borderRadius: '12px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: lines.length > 0 ? '8px' : '0' }}>
                  <span style={{ fontSize: '10px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.5px' }}>
                    SERVICES ON THIS VISIT
                  </span>
                  <span style={{ fontSize: '11px', fontWeight: 800, color: '#0f172a' }}>
                    {lines.length + (draftHasService ? 1 : 0)} item{lines.length + (draftHasService ? 1 : 0) === 1 ? '' : 's'} · ₹{_totalAmount.toLocaleString()}
                  </span>
                </div>

                {lines.map((line, idx) => {
                  const isExisting = !!line.id;
                  const isReported = ['REPORTED', 'DELIVERED'].includes((line.status || '').toUpperCase());
                  return (
                    <div key={line.id || `new-${idx}`} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', borderRadius: '10px', background: 'white', marginBottom: '6px', border: '1px solid #e2e8f0' }}>
                      <span style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', background: '#eff6ff', padding: '3px 6px', borderRadius: '6px' }}>{line.modality || 'OT'}</span>
                      <span style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b', flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{line.serviceName}</span>
                      {isExisting && (
                        <span style={{ fontSize: '9px', fontWeight: 900, color: '#047857', background: '#d1fae5', padding: '2px 6px', borderRadius: '999px' }}>SAVED</span>
                      )}
                      <span style={{ fontSize: '11px', fontWeight: 900, color: '#0f172a' }}>₹{Number(line.amount || 0).toLocaleString()}</span>
                      <button type="button" onClick={() => editLine(idx)} style={{ width: '26px', height: '26px', borderRadius: '8px', background: '#eff6ff', border: '1px solid #bfdbfe', color: '#1d4ed8', fontWeight: 900, cursor: 'pointer' }}>✎</button>
                      <button type="button" onClick={() => removeLine(idx)} style={{ width: '26px', height: '26px', borderRadius: '8px', background: '#fff1f2', border: '1px solid #fecdd3', color: '#e11d48', fontWeight: 900, cursor: 'pointer' }}>✕</button>
                    </div>
                  );
                })}

                {draftHasService && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 10px', borderRadius: '10px', background: '#eff6ff', border: '1.5px dashed #93c5fd', marginTop: '6px' }}>
                    <span style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', background: 'white', padding: '3px 6px', borderRadius: '6px' }}>{(editingAppointment.modality || 'OT').toUpperCase()}</span>
                    <span style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b', flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{editingAppointment.service} <span style={{ opacity: 0.6, fontSize: '10px' }}>· primary</span></span>
                    <span style={{ fontSize: '11px', fontWeight: 900, color: '#0f172a' }}>₹{Number(editingAppointment.amount || 0).toLocaleString()}</span>
                    <button type="button" onClick={removePrimary} style={{ width: '26px', height: '26px', borderRadius: '8px', background: '#fff1f2', border: '1px solid #fecdd3', color: '#e11d48', fontWeight: 900, cursor: 'pointer' }}>✕</button>
                  </div>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={addCurrentDraft}
              disabled={!draftHasService}
              style={{
                marginTop: '12px',
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                border: '1.5px dashed #93c5fd',
                background: draftHasService ? '#eff6ff' : '#f8fafc',
                color: draftHasService ? '#1d4ed8' : '#94a3b8',
                cursor: draftHasService ? 'pointer' : 'not-allowed',
                fontSize: '12px',
                fontWeight: 900,
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px'
              }}
            >
              <span style={{ fontSize: '16px', lineHeight: 1 }}>+</span>
              Add Another Service To Visit
            </button>
          </div>

          {/* Card 5: Clinical Routing & Notes */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">🏥 CLINICAL ROUTING & NOTES</span>
            </div>

            <div className="android-form-group">
              <label className="android-label">PRIORITY <span style={{ color: '#e74c3c' }}>*</span></label>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '8px' }}>
                {[
                  { id: 'STAT', label: '🚨 STAT', color: '#dc2626' },
                  { id: 'URGENT', label: '⚠️ Urgent', color: '#d97706' },
                  { id: 'ROUTINE', label: '🟢 Routine', color: '#16a34a' },
                ].map(opt => {
                  const active = (editingAppointment.priority || 'ROUTINE') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setEditingAppointment({ ...editingAppointment, priority: opt.id })}
                      style={{
                        padding: '12px 6px',
                        borderRadius: '12px',
                        border: `2px solid ${active ? opt.color : '#e2e8f0'}`,
                        background: active ? opt.color : '#f8fafc',
                        color: active ? 'white' : opt.color,
                        fontWeight: 900,
                        fontSize: '12px',
                        cursor: 'pointer'
                      }}
                    >{opt.label}</button>
                  );
                })}
              </div>
            </div>

            <div className="android-form-group" style={{ marginTop: '12px' }}>
              <label className="android-label">LEAD SPECIALIST <span style={{ color: '#e74c3c' }}>*</span></label>
              <select
                className="android-input"
                value={editingAppointment.doctor || ''}
                onChange={e => setEditingAppointment({ ...editingAppointment, doctor: e.target.value })}
              >
                <option value="">Select Specialist...</option>
                {doctors.map(d => <option key={d} value={d}>👨‍⚕️ {d}</option>)}
              </select>
            </div>

            <div className="android-form-group" style={{ marginTop: '12px' }}>
              <label className="android-label">CLINICAL NOTES</label>
              <textarea
                placeholder="Any additional instructions or context..."
                className="android-input"
                style={{ minHeight: '80px', resize: 'vertical' }}
                value={editingAppointment.notes || ''}
                onChange={e => setEditingAppointment({ ...editingAppointment, notes: e.target.value })}
              />
            </div>
          </div>

          {/* Card 6: Visit Summary Tile */}
          <div className="android-card" style={{ background: 'linear-gradient(135deg, #0f172a 0%, #1e293b 100%)', color: 'white', border: 'none' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
              <span style={{ fontSize: '10px', fontWeight: 900, color: '#93c5fd', letterSpacing: '1px' }}>TOTAL BILL SUMMARY</span>
              <span style={{ fontSize: '14px', fontWeight: 900, color: '#38bdf8' }}>₹{_totalAmount.toLocaleString()}</span>
            </div>
            <div style={{ fontSize: '12px', color: '#cbd5e1', fontWeight: 700 }}>
              {editingAppointment.patientName || 'Unnamed Patient'} • {editingAppointment.doctor || 'No Specialist'} • {editingAppointment.priority || 'ROUTINE'}
            </div>
            {_totalCut > 0 && (
              <div style={{ fontSize: '11px', color: '#fcd34d', fontWeight: 800, marginTop: '6px' }}>
                Total Referral Cut • ₹{_totalCut.toLocaleString()}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="android-booking-bottombar">
          <button
            type="button"
            className="android-btn-secondary"
            onClick={() => { setIsEditingOpen(false); setEditServices([]); }}
          >✕ CANCEL</button>
          <button
            type="button"
            className="android-btn-primary success"
            disabled={isSavingEdit}
            onClick={() => handleEditAppointment()}
          >
            {isSavingEdit ? '⏳ SAVING...' : `💾 SAVE CHANGES • ₹${_totalAmount.toLocaleString()}`}
          </button>
        </div>

        {/* Reschedule-to-future refund choice modal */}
        {futureRefundModal && (
          <div onClick={() => setFutureRefundModal(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,30,0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100001, padding: '20px' }}>
            <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '400px', background: 'white', borderRadius: '20px', overflow: 'hidden', boxShadow: '0 25px 60px rgba(0,0,0,0.5)' }}>
              <div style={{ padding: '20px', background: 'linear-gradient(135deg, #0a1628, #0f52ba)', color: 'white' }}>
                <div style={{ fontSize: '11px', fontWeight: 900, letterSpacing: '1px', opacity: 0.8 }}>MOVING TO FUTURE DATE</div>
                <div style={{ fontSize: '18px', fontWeight: 900, marginTop: '4px' }}>Return Collected Payment</div>
              </div>
              <div style={{ padding: '20px' }}>
                <div style={{ fontSize: '13px', fontWeight: 600, color: '#475569', lineHeight: 1.5, marginBottom: '16px' }}>
                  This visit is moving to a future date. How should any money already collected be handled?
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <button type="button" onClick={() => { setFutureRefundModal(false); handleEditAppointment('WALLET'); }}
                    style={{ padding: '14px', borderRadius: '14px', border: '1.5px solid #bfdbfe', background: '#eff6ff', color: '#1d4ed8', fontSize: '13px', fontWeight: 900, cursor: 'pointer', textAlign: 'left' }}>
                    💳 Hold as Credit (Carry forward / Refundable later)
                  </button>
                  <button type="button" onClick={() => { setFutureRefundModal(false); handleEditAppointment('CASH'); }}
                    style={{ padding: '14px', borderRadius: '14px', border: '1.5px solid #bbf7d0', background: '#f0fdf4', color: '#166534', fontSize: '13px', fontWeight: 900, cursor: 'pointer', textAlign: 'left' }}>
                    💵 Refund as Cash Now
                  </button>
                  <button type="button" onClick={() => setFutureRefundModal(false)}
                    style={{ padding: '12px', borderRadius: '14px', border: '1.5px solid #dee2e6', background: 'white', color: '#64748b', fontSize: '13px', fontWeight: 900, cursor: 'pointer', textAlign: 'center' }}>
                    Cancel
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  };

  // PREMIUM EDIT APPOINTMENT DRAWER
  const renderEditDrawer = () => {
    if (!isEditingOpen || !editingAppointment) return null;
    if (isMobile) return renderMobileAndroidEditing();

    return (
      <div
        onClick={() => { setIsEditingOpen(false); setEditServices([]); }}
        style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backdropFilter: 'blur(4px)', background: 'rgba(10, 22, 40, 0.45)', zIndex: 10000 }}
      >
        <div 
          style={{ position: 'absolute', right: 0, top: 0, height: '100%', padding: 0, width: '560px', maxWidth: '100%', background: '#fff', display: 'flex', flexDirection: 'column', boxShadow: '-12px 0 40px rgba(10,22,40,0.18)' }} 
          onClick={e => e.stopPropagation()}
        >
          {/* Tactical Header */}
          <div style={{ padding:'22px 24px 20px', background:`linear-gradient(135deg,#0a1628 0%,#1e3a5f 100%)`, position:'relative', overflow:'hidden', flexShrink:0 }}>
            <div style={{ position:'absolute',top:0,left:0,right:0,height:'3px',background:`linear-gradient(90deg,transparent,#d4af37 30%,#ffd700 50%,#d4af37 70%,transparent)` }} />
            <div style={{ display:'flex', justifyContent:'space-between', alignItems:'flex-start' }}>
              <div>
                <div style={{ display:'inline-block', padding:'4px 8px', background:'rgba(255,255,255,0.1)', borderRadius:'6px', fontSize:'9px', fontWeight:950, color:'#d4af37', letterSpacing:'1px', textTransform:'uppercase', marginBottom:'10px' }}>
                  ID: {editingAppointment.id || editingAppointment.displayId || editingAppointment.appointmentId}
                </div>
                <h3 style={{ margin:0,fontSize:'18px',fontWeight:800,color:'white',letterSpacing:'-0.2px' }}>
                  Modify Appointment
                </h3>
                <p style={{ margin:'5px 0 0', fontSize:'12px', color:'rgba(255,255,255,0.6)' }}>Update appointment details below</p>
              </div>
            </div>
          </div>
          <form onSubmit={e => { e.preventDefault(); handleEditAppointment(); }} style={{ flex: 1, overflowY: 'auto', padding: '20px 24px' }}>
            <div style={{ marginBottom: '25px' }}>
                <label style={{ fontSize: '10px', color: '#0f52ba', fontWeight: 800, marginBottom: '12px', display: 'block', letterSpacing: '1px' }}>ENTER PATIENT DEMOGRAPHICS</label>
                
                <div className="form-group" style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>FULL NAME <span style={{ color: '#e74c3c' }}>*</span></label>
                  <input 
                    type="text" 
                    required 
                    placeholder="e.g. Michael Thorne" 
                    style={{ 
                      width: '100%',
                      fontSize: '13px', 
                      padding: '8px 12px',
                      borderRadius: '10px',
                      border: '1.5px solid #dee2e6',
                      outline: 'none', fontWeight: 600
                    }} 
                    value={editingAppointment.patientName || ''}
                    onChange={e => setEditingAppointment({...editingAppointment, patientName: e.target.value})}
                  />
                </div>
                
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '15px', marginBottom: '15px' }}>
                  <div className="form-group">
                    <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>AGE <span style={{ color: '#e74c3c' }}>*</span></label>
                    <div style={{
                      display: 'flex', alignItems: 'stretch',
                      border: '1.5px solid #dee2e6',
                      borderRadius: '10px',
                      overflow: 'hidden',
                      height: '38px'
                    }}>
                      <input
                        type="text"
                        required
                        placeholder={editingAppointment.patientAgeUnit === 'M' ? '6' : editingAppointment.patientAgeUnit === 'D' ? '15' : '25'}
                        inputMode="numeric"
                        style={{
                          flex: 1, minWidth: 0,
                          fontSize: '13px',
                          padding: '8px 10px',
                          border: 'none', outline: 'none',
                          background: 'transparent',
                          fontWeight: 600
                        }}
                        value={editingAppointment.patientAgeValue || ''}
                        onChange={e => setEditingAppointment({...editingAppointment, patientAgeValue: e.target.value.replace(/[^0-9.]/g, '')})}
                      />
                      <div style={{ display: 'flex', borderLeft: '1.5px solid #dee2e6' }}>
                        {['Y', 'M', 'D'].map(u => {
                          const active = editingAppointment.patientAgeUnit === u;
                          return (
                            <button
                              key={u}
                              type="button"
                              onClick={() => setEditingAppointment({...editingAppointment, patientAgeUnit: u})}
                              title={u === 'Y' ? 'Years' : u === 'M' ? 'Months' : 'Days'}
                              style={{
                                background: active ? '#0f52ba' : 'transparent',
                                color: active ? 'white' : '#64748b',
                                border: 'none',
                                padding: '0 10px',
                                fontSize: '11px', fontWeight: 950, letterSpacing: '0.5px',
                                cursor: 'pointer',
                                transition: 'background 0.15s',
                              }}
                            >{u}</button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div className="form-group">
                    <label style={{ fontSize: '10px', fontWeight: 700, color: '#64748b', marginBottom: '4px', display: 'block' }}>GENDER</label>
                    <div style={{ display: 'flex', alignItems: 'stretch', border: '1.5px solid #dee2e6', borderRadius: '10px', overflow: 'hidden', height: '38px' }}>
                      {[{ v: 'Female', l: 'F' }, { v: 'Male', l: 'M' }].map(g => {
                        const active = editingAppointment.patientGender === g.v;
                        return (
                          <button
                            key={g.v}
                            type="button"
                            onClick={() => setEditingAppointment({...editingAppointment, patientGender: g.v})}
                            title={g.v}
                            style={{
                              flex: 1,
                              background: active ? '#0f52ba' : 'transparent',
                              color: active ? 'white' : '#64748b',
                              border: 'none',
                              fontSize: '13px', fontWeight: 900, letterSpacing: '0.5px',
                              cursor: 'pointer', transition: 'background 0.15s',
                            }}
                          >{g.l}</button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>MOBILE <span style={{ color: '#94a3b8', fontWeight: 600 }}>(optional)</span></label>
                  <input
                    type="tel"
                    placeholder="10-digit mobile (optional)"
                    style={{
                      width: '100%',
                      fontSize: '13px',
                      padding: '8px 12px',
                      borderRadius: '10px',
                      border: '1.5px solid #dee2e6',
                      outline: 'none', fontWeight: 600
                    }}
                    value={editingAppointment.mobile || ''}
                    onChange={e => {
                      const val = e.target.value.replace(/\D/g, '').slice(0, 10);
                      setEditingAppointment({...editingAppointment, mobile: val});
                    }}
                  />
                </div>

                <div className="form-group" style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '10px', fontWeight: 800, color: '#0f52ba', letterSpacing: '0.5px', marginBottom: '4px', display: 'block' }}>SOURCE OF INFORMATION</label>
                  <PatientSourceSelect variant="field" value={editingAppointment.sourceOfInfo || ''} onChange={v => setEditingAppointment({ ...editingAppointment, sourceOfInfo: v })} />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '10px', marginBottom: '15px' }}>
                  <div className="form-group">
                    <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>VILLAGE</label>
                    <input type="text" placeholder="Village" style={{ width: '100%', fontSize: '13px', padding: '8px 10px', borderRadius: '10px', border: '1.5px solid #dee2e6', outline: 'none', fontWeight: 600 }} value={editingAppointment.village || ''} onChange={e => setEditingAppointment({...editingAppointment, village: e.target.value})} />
                  </div>
                  <div className="form-group">
                    <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>BLOCK</label>
                    <input type="text" placeholder="Block" style={{ width: '100%', fontSize: '13px', padding: '8px 10px', borderRadius: '10px', border: '1.5px solid #dee2e6', outline: 'none', fontWeight: 600 }} value={editingAppointment.block || ''} onChange={e => setEditingAppointment({...editingAppointment, block: e.target.value})} />
                  </div>
                  <div className="form-group">
                    <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>DISTRICT</label>
                    <input type="text" placeholder="District" style={{ width: '100%', fontSize: '13px', padding: '8px 10px', borderRadius: '10px', border: '1.5px solid #dee2e6', outline: 'none', fontWeight: 600 }} value={editingAppointment.district || ''} onChange={e => setEditingAppointment({...editingAppointment, district: e.target.value})} />
                  </div>
                </div>

                <div className="form-group" style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '10px', fontWeight: 700, marginBottom: '4px', display: 'block' }}>ADDRESS / RESIDENCE DATA</label>
                  <input 
                    type="text" 
                    placeholder="Street, Landmark..." 
                    style={{ width: '100%', fontSize: '13px', padding: '8px 10px', height: '38px', borderRadius: '10px', border: '1.5px solid #dee2e6', outline: 'none', fontWeight: 600 }} 
                    value={editingAppointment.address || ''} 
                    onChange={e => setEditingAppointment({...editingAppointment, address: e.target.value})} 
                  />
                </div>


              <div style={{ marginBottom: '25px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b', marginBottom: '15px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>Service Details</h4>
                
                <div style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Scheduled Date <span style={{ color: '#ef4444' }}>*</span></label>
                  <input type="date" required value={editingAppointment.dateTime ? editingAppointment.dateTime.split('T')[0] : (editingAppointment.date || '')} onChange={e => { const newDate = e.target.value; let currentTime = '12:00:00'; if (editingAppointment.dateTime && editingAppointment.dateTime.includes('T')) { const timePart = editingAppointment.dateTime.split('T')[1]; currentTime = timePart.replace('Z', ''); } setEditingAppointment({...editingAppointment, dateTime: `${newDate}T${currentTime}`, date: newDate}); }} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b' }} />
                </div>

                <div style={{ display: 'flex', gap: '15px', marginBottom: '15px' }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Modality <span style={{ color: '#ef4444' }}>*</span></label>
                    <select required value={editingAppointment.modality || 'X-RAY'} onChange={e => setEditingAppointment({...editingAppointment, modality: e.target.value, service: '', amount: 0, referralCutValue: 0})} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b', height: '44px' }}>
                      {MODALITIES.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>
                  <div style={{ flex: 2, position: 'relative' }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Service / Procedure <span style={{ color: '#ef4444' }}>*</span></label>
                    <input type="text" required placeholder="e.g. Chest X-Ray" value={editingAppointment.service || ''} onChange={e => { const val = e.target.value; setEditingAppointment(prev => ({ ...prev, service: val })); const match = serviceRegistry.find(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase() === val.toLowerCase()); if (match) { setEditingAppointment(prev => ({...prev, amount: match.amount, referralCutValue: match.referralCutValue || 0})); } }} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b' }} />
                    
                    {/* Auto-suggest dropdown */}
                    {editingAppointment.service?.length > 0 && serviceRegistry.some(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase().includes(editingAppointment.service.toLowerCase()) && s.serviceName !== editingAppointment.service) && (
                      <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, background: 'white', border: '1px solid #e2e8f0', borderRadius: '12px', boxShadow: '0 10px 30px rgba(0,0,0,0.1)', zIndex: 100, maxHeight: '150px', overflowY: 'auto', marginTop: '4px' }}>
                        {serviceRegistry.filter(s => s.modality === editingAppointment.modality && s.serviceName.toLowerCase().includes(editingAppointment.service.toLowerCase())).map(s => (
                          <div key={s.id} onClick={() => setEditingAppointment({...editingAppointment, service: s.serviceName, amount: s.amount, referralCutValue: s.referralCutValue || 0})} style={{ padding: '10px 15px', borderBottom: '1px solid #f8fafc', cursor: 'pointer' }} onMouseOver={e => e.currentTarget.style.background = '#f0f4ff'} onMouseOut={e => e.currentTarget.style.background = 'white'}>
                            <div style={{ fontSize: '12px', fontWeight: 800 }}>{s.serviceName}</div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <div style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Service Amount (₹) <span style={{ color: '#ef4444' }}>*</span></label>
                  <input type="number" required value={editingAppointment.amount || 0} onChange={e => setEditingAppointment({...editingAppointment, amount: parseFloat(e.target.value) || 0})} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b' }} />
                  {editingAppointment.referralCutValue > 0 && (
                    <div style={{ fontSize: '10px', fontWeight: 800, color: '#0f52ba', marginTop: '6px' }}>
                      <span style={{ opacity: 0.6 }}>SYSTEM REFERRAL CUT: </span>₹{(editingAppointment.referralCutValue || 0).toLocaleString()}
                    </div>
                  )}
                </div>

                {/* New-service quick-add (edit parity with booking): appears only
                    when the typed modality+service isn't in the catalogue yet.
                    Saving it creates the service AND the modality's report
                    template, so a service added during a modify reports with a
                    template — and the referral box below lets the desk set the
                    max referral. Without this, both were missing on edit. */}
                {(() => {
                  const mod  = String(editingAppointment.modality || '').trim();
                  const name = String(editingAppointment.service || '').trim();
                  if (!mod || !name) return null;
                  const inCatalogue = serviceRegistry.some(s =>
                    String(s.modality).toUpperCase() === mod.toUpperCase() &&
                    String(s.serviceName).toLowerCase() === name.toLowerCase());
                  if (inCatalogue) return null;
                  const priced = Number(editingAppointment.amount) > 0;
                  return (
                    <div style={{ marginBottom: '15px', padding: '12px 14px', borderRadius: '12px', border: '1px dashed #f59e0b', background: '#fffbeb' }}>
                      <div style={{ fontSize: '10px', fontWeight: 900, color: '#92400e', letterSpacing: '0.5px', marginBottom: '6px' }}>
                        NEW SERVICE — NOT IN YOUR {mod.toUpperCase()} CATALOGUE
                      </div>
                      <div style={{ fontSize: '11px', color: '#78716c', marginBottom: '10px', lineHeight: 1.5 }}>
                        Save “{name}” to create its report template and reuse it later. Set the maximum referral payout, then save.
                      </div>
                      <div style={{ display: 'flex', gap: '10px', alignItems: 'flex-end', flexWrap: 'wrap' }}>
                        <div style={{ flex: 1, minWidth: '130px' }}>
                          <label style={{ fontSize: '9px', fontWeight: 800, letterSpacing: '0.5px', color: '#92400e', marginBottom: '4px', display: 'block' }}>MAX REFERRAL (₹)</label>
                          <input
                            type="number"
                            min="0"
                            value={editingAppointment.referralCutValue ?? 0}
                            onChange={e => setEditingAppointment({ ...editingAppointment, referralCutValue: e.target.value === '' ? 0 : parseFloat(e.target.value) })}
                            placeholder="e.g. 100"
                            style={{ fontSize: '13px', padding: '8px 10px', height: '36px', borderRadius: '10px', width: '100%', border: '1px solid #fde68a' }}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={editQuickAddBusy || !priced}
                          onClick={handleEditQuickAddService}
                          title={priced ? 'Save this service to your catalogue' : 'Enter a price above first'}
                          style={{
                            padding: '9px 16px', height: '36px', borderRadius: '10px', border: 'none',
                            background: (editQuickAddBusy || !priced) ? '#fcd34d' : '#f59e0b',
                            color: '#fff', fontSize: '12px', fontWeight: 900, fontFamily: 'inherit',
                            cursor: (editQuickAddBusy || !priced) ? 'not-allowed' : 'pointer', whiteSpace: 'nowrap',
                          }}
                        >
                          {editQuickAddBusy ? 'Saving…' : '＋ Save to catalogue'}
                        </button>
                      </div>
                      {!priced && (
                        <div style={{ fontSize: '9px', color: '#b45309', marginTop: '6px', fontWeight: 700 }}>Enter a price in the field above to enable saving.</div>
                      )}
                    </div>
                  );
                })()}

                {/* Multi-service tray for edits. Mirrors the create-flow
                    tray but tracks each line's existing AppointmentService
                    id so the server's reconciler keeps that row in place
                    (preserving its status, TAT timestamps, and any
                    attached report / study / commission). Removing a line
                    with an id silently soft-deletes it on save; lines
                    without an id are inserted. The inputs above keep
                    modelling the "primary" service line (index 0) so
                    today's single-modality UX stays familiar. */}
                {(() => {
                  const draftHasService = !!String(editingAppointment.service || '').trim();
                  const lines = editServices || [];
                  const totalAmount =
                    lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0) +
                    (draftHasService ? (Number(editingAppointment.amount) || 0) : 0);

                  const addCurrentDraft = () => {
                    if (!draftHasService) return;
                    // Block adding the same modality + service twice to one visit
                    // (mirrors the booking-time duplicate rule). The same modality
                    // with a different service name is allowed (e.g. two MRI lines).
                    const norm = (s) => String(s ?? '').trim().toLowerCase();
                    const draftKey = `${norm(editingAppointment.modality)}|${norm(editingAppointment.service)}`;
                    if ((editServices || []).some(l => `${norm(l.modality)}|${norm(l.serviceName)}` === draftKey)) {
                      showNotif('warning', 'SERVICE ALREADY ADDED', 'This modality & service is already on the visit. Pick a different service, or rename it to tell them apart.');
                      return;
                    }
                    setEditServices(prev => [
                      ...prev,
                      {
                        // Preserve the ID if this is an existing service line
                        id:               editingAppointment._primaryServiceId || null,
                        serviceName:      String(editingAppointment.service || '').trim(),
                        modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
                        amount:           Number(editingAppointment.amount) || 0,
                        referralCutValue: Number(editingAppointment.referralCutValue) || 0,
                      },
                    ]);
                    // Clear draft so the user can compose the next line.
                    // Keep the modality picker on its current value — the
                    // common case is the same scan family for a multi-line
                    // visit (e.g. both knees, both shoulders).
                    setEditingAppointment(prev => ({
                      ...prev,
                      service: '',
                      amount: 0,
                      referralCutValue: 0,
                      _primaryServiceId: null,
                    }));
                  };

                  const editLine = (idx) => {
                    const line = editServices[idx];
                    const currentDraft = draftHasService ? {
                      id:               editingAppointment._primaryServiceId || null,
                      serviceName:      String(editingAppointment.service || '').trim(),
                      modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
                      amount:           Number(editingAppointment.amount) || 0,
                      referralCutValue: Number(editingAppointment.referralCutValue) || 0,
                    } : null;

                    setEditServices(prev => {
                      const copy = [...prev];
                      copy.splice(idx, 1);
                      if (currentDraft) copy.push(currentDraft);
                      return copy;
                    });
                    
                    setEditingAppointment(prev => ({
                      ...prev,
                      service: line.serviceName,
                      modality: line.modality,
                      amount: line.amount,
                      referralCutValue: line.referralCutValue,
                      _primaryServiceId: line.id
                    }));
                  };

                  const removeLine = (idx) => {
                    setEditServices(prev => prev.filter((_, i) => i !== idx));
                  };

                  // Remove the "primary" line (the one in the inputs above). If
                  // other services are queued, the next one is promoted into the
                  // inputs so there's always a primary; otherwise the draft is
                  // cleared so the user can type a fresh service in its place.
                  const removePrimary = () => {
                    const list = editServices || [];
                    if (list.length > 0) {
                      const [next, ...remaining] = list;
                      setEditingAppointment(p => ({
                        ...p,
                        modality:         next.modality || p.modality,
                        service:          next.serviceName || '',
                        amount:           Number(next.amount) || 0,
                        referralCutValue: Number(next.referralCutValue) || 0,
                        _primaryServiceId: next.id || null,
                      }));
                      setEditServices(remaining);
                    } else {
                      setEditingAppointment(p => ({ ...p, service: '', amount: 0, referralCutValue: 0, _primaryServiceId: null }));
                    }
                  };

                  return (
                    <>
                      {(lines.length > 0 || draftHasService) && (
                        <div style={{
                          marginTop: '8px',
                          padding: '10px 12px',
                          background: '#f8fafc',
                          border: '1px dashed #cbd5e1',
                          borderRadius: '10px',
                        }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: lines.length > 0 ? '8px' : '0' }}>
                            <span style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.6px', textTransform: 'uppercase' }}>
                              Services on this visit
                            </span>
                            <span style={{ fontSize: '10px', fontWeight: 800, color: '#0f172a' }}>
                              {lines.length + (draftHasService ? 1 : 0)} item{lines.length + (draftHasService ? 1 : 0) === 1 ? '' : 's'} · ₹{totalAmount.toLocaleString()}
                            </span>
                          </div>

                          {/* Already-committed lines (primary lives in the
                              inputs above, so it isn't repeated here). */}
                          {lines.map((line, idx) => {
                            const isExisting = !!line.id;
                            const isReported = ['REPORTED', 'DELIVERED'].includes((line.status || '').toUpperCase());
                            return (
                              <div key={line.id || `new-${idx}`} style={{
                                display: 'flex', alignItems: 'center', gap: '8px',
                                padding: '7px 9px', borderRadius: '8px',
                                background: 'white', marginBottom: '4px',
                                border: '1px solid #e2e8f0',
                              }}>
                                <span style={{
                                  fontSize: '8px', fontWeight: 900, letterSpacing: '0.4px',
                                  color: '#0f52ba', background: '#eff6ff',
                                  padding: '2px 6px', borderRadius: '4px',
                                }}>{line.modality || 'OT'}</span>
                                <span style={{ fontSize: '11px', fontWeight: 700, color: '#1e293b', flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={line.serviceName}>
                                  {line.serviceName}
                                </span>
                                {isExisting && (
                                  <span title="Existing service line — will be updated, not recreated" style={{
                                    fontSize: '8px', fontWeight: 900,
                                    color: '#047857', background: '#d1fae5',
                                    padding: '2px 6px', borderRadius: '999px',
                                    border: '1px solid #a7f3d0',
                                  }}>SAVED</span>
                                )}
                                <span style={{ fontSize: '10px', fontWeight: 800, color: '#0f172a' }}>
                                  ₹{Number(line.amount || 0).toLocaleString()}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => editLine(idx)}
                                  aria-label={`Edit ${line.serviceName}`}
                                  title="Edit this service"
                                  style={{
                                    width: '22px', height: '22px', borderRadius: '6px',
                                    background: '#eff6ff', border: '1px solid #bfdbfe',
                                    color: '#1d4ed8', cursor: 'pointer', fontSize: '11px', fontWeight: 900,
                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                  }}
                                >✎</button>
                                <button
                                  type="button"
                                  onClick={() => removeLine(idx)}
                                  aria-label={`Remove ${line.serviceName}`}
                                  title={isReported ? 'This service already has a report — removing it will soft-delete the line on save.' : 'Remove this service'}
                                  style={{
                                    width: '22px', height: '22px', borderRadius: '6px',
                                    background: '#fff1f2', border: '1px solid #fecdd3',
                                    color: '#e11d48', cursor: 'pointer', fontSize: '12px', fontWeight: 900,
                                    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                  }}
                                >✕</button>
                              </div>
                            );
                          })}

                          {/* Primary draft preview — the inputs above. */}
                          {draftHasService && (
                            <div style={{
                              display: 'flex', alignItems: 'center', gap: '8px',
                              padding: '7px 9px', borderRadius: '8px',
                              background: '#eff6ff', border: '1px dashed #93c5fd',
                            }}>
                              <span style={{
                                fontSize: '8px', fontWeight: 900, letterSpacing: '0.4px',
                                color: '#0f52ba', background: 'white',
                                padding: '2px 6px', borderRadius: '4px',
                              }}>{(editingAppointment.modality || 'OT').toUpperCase()}</span>
                              <span style={{ fontSize: '11px', fontWeight: 700, color: '#1e293b', flex: 1, minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {editingAppointment.service} <span style={{ opacity: 0.6, fontSize: '9px', fontWeight: 600 }}>· primary</span>
                              </span>
                              <span style={{ fontSize: '10px', fontWeight: 800, color: '#0f172a' }}>
                                ₹{Number(editingAppointment.amount || 0).toLocaleString()}
                              </span>
                              <button
                                type="button"
                                onClick={removePrimary}
                                aria-label={`Remove ${editingAppointment.service}`}
                                title="Remove this service"
                                style={{
                                  width: '22px', height: '22px', borderRadius: '6px',
                                  background: '#fff1f2', border: '1px solid #fecdd3',
                                  color: '#e11d48', cursor: 'pointer', fontSize: '12px', fontWeight: 900,
                                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                }}
                              >✕</button>
                            </div>
                          )}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={addCurrentDraft}
                        disabled={!draftHasService}
                        style={{
                          marginTop: '8px',
                          width: '100%',
                          padding: '9px 10px',
                          borderRadius: '10px',
                          border: '1px dashed #93c5fd',
                          background: draftHasService ? '#eff6ff' : '#f8fafc',
                          color: draftHasService ? '#1d4ed8' : '#94a3b8',
                          cursor: draftHasService ? 'pointer' : 'not-allowed',
                          fontSize: '11px',
                          fontWeight: 800,
                          letterSpacing: '0.3px',
                          fontFamily: 'inherit',
                          display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                        }}
                        title={draftHasService ? 'Add the current service line and start another' : 'Fill in a service first'}
                      >
                        <span style={{ fontSize: '14px', lineHeight: 1 }}>+</span>
                        Add another service to this visit
                      </button>
                    </>
                  );
                })()}
              </div>

              <div style={{ marginBottom: '25px' }}>
                <h4 style={{ fontSize: '13px', fontWeight: 800, color: '#1e293b', marginBottom: '15px', borderBottom: '1px solid #e2e8f0', paddingBottom: '8px' }}>Routing & Notes</h4>

                <div style={{ display: 'flex', gap: '15px', marginBottom: '15px' }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Appointment Date <span style={{ color: '#ef4444' }}>*</span></label>
                    <input
                      type="date"
                      required
                      value={(() => {
                        const raw = editingAppointment.dateTime || '';
                        const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
                        return m ? m[1] : '';
                      })()}
                      onChange={e => {
                        const newDate = e.target.value;
                        if (!newDate) return;
                        // Keep the existing time-of-day — only the day is meaningful
                        // for rescheduling (re-tokenization / move-to-future refund
                        // logic both key off the DATE, not the clock time).
                        const prevD = editingAppointment.dateTime ? new Date(editingAppointment.dateTime) : null;
                        const pad = n => String(n).padStart(2, '0');
                        const timePart = prevD && !Number.isNaN(prevD.getTime())
                          ? `${pad(prevD.getHours())}:${pad(prevD.getMinutes())}:${pad(prevD.getSeconds())}`
                          : '00:00:00';
                        setEditingAppointment({ ...editingAppointment, dateTime: `${newDate}T${timePart}` });
                      }}
                      style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b', height: '44px' }}
                    />
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Priority</label>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '6px' }}>
                      {[
                        { id: 'STAT',    label: 'STAT',    color: '#dc2626' },
                        { id: 'URGENT',  label: 'Urgent',  color: '#d97706' },
                        { id: 'ROUTINE', label: 'Routine', color: '#16a34a' },
                      ].map(opt => {
                        const active = (editingAppointment.priority || 'ROUTINE') === opt.id;
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => setEditingAppointment({ ...editingAppointment, priority: opt.id })}
                            style={{
                              height: '44px', borderRadius: '12px', cursor: 'pointer',
                              border: `2px solid ${active ? opt.color : '#e2e8f0'}`,
                              background: active ? opt.color : '#f8fafc',
                              color: active ? 'white' : opt.color,
                              fontWeight: 900, fontSize: '11px', letterSpacing: '0.3px',
                            }}
                          >{opt.label}</button>
                        );
                      })}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '15px', marginBottom: '15px' }}>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Lead Specialist <span style={{ color: '#ef4444' }}>*</span></label>
                    <select required value={editingAppointment.doctor || ''} onChange={e => setEditingAppointment({...editingAppointment, doctor: e.target.value})} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b', height: '44px' }}>
                      <option value="">Select Specialist...</option>
                      {doctors.map(d => <option key={d} value={d}>{d}</option>)}
                    </select>
                  </div>
                  <div style={{ flex: 1 }}>
                    <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Referred By</label>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input type="text" placeholder="Search referrers..." value={editingAppointment.referredBy || ''} onChange={e => {
                        setEditingAppointment({...editingAppointment, referredBy: e.target.value, referrerId: null});
                        if (e.target.value.trim().length > 1) searchReferrers(e.target.value);
                        else setReferrers([]);
                      }} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b' }} />
                    </div>
                    {/* Fast typeahead — pick a known referrer to auto-fill their
                        profile (type, contact, supporting doctor) instead of retyping. */}
                    {(() => {
                      if (editingAppointment.referrerId) return null;
                      const q = (editingAppointment.referredBy || '').trim().toLowerCase();
                      if (q.length < 1) return null;
                      const matches = (referrers || [])
                        .filter(r => (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                        .slice(0, 6);
                      if (matches.length === 0) return null;
                      return (
                        <div style={{ marginTop: '8px', display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                          <span style={{ fontSize: '8px', fontWeight: 900, color: '#b45309', letterSpacing: '0.5px' }}>DID YOU MEAN</span>
                          {matches.map(r => (
                            <button
                              key={r.referrerId || r.id || r.name}
                              type="button"
                              onClick={() => setEditingAppointment(prev => ({
                                ...prev,
                                referredBy: r.name,
                                referrerId: r.referrerId || r.id,
                                referrerContact: r.contact || prev.referrerContact || '',
                                referrerIsDoctor: r.isDoctor !== false,
                                referrerEmail: r.email || '',
                                referrerSpecialty: r.specialty || '',
                                referrerDegree: r.degree || '',
                                referrerAddress: r.address || '',
                                referrerSupportedByDoctor: r.isDoctor === false ? (r.supportedByDoctor || ownerDetails?.name || '') : '',
                              }))}
                              style={{ padding: '5px 11px', borderRadius: '20px', border: '1px solid #fde68a', background: '#fffbeb', color: '#92400e', fontSize: '10px', fontWeight: 800, cursor: 'pointer' }}
                            >
                              {r.name}{r.contact ? ` · ${r.contact}` : ''}{r.address ? ` · 📍 ${r.address}` : ''}{r.isDoctor === false ? ' · agent' : ''}
                            </button>
                          ))}
                        </div>
                      );
                    })()}

                    {/* Self / walk-in — no external referrer (no commission). */}
                    <button type="button"
                      onClick={() => setEditingAppointment(prev => ({ ...prev, referredBy: 'Self', referrerContact: '', referrerIsDoctor: false, referrerSupportedByDoctor: ownerDetails?.name || '' }))}
                      style={{ marginTop: '8px', padding: '6px 14px', borderRadius: '20px',
                        border: (editingAppointment.referredBy || '').trim().toLowerCase() === 'self' ? '1.5px solid #0f52ba' : '1px solid #dbeafe',
                        background: (editingAppointment.referredBy || '').trim().toLowerCase() === 'self' ? '#0f52ba' : '#f0f7ff',
                        color: (editingAppointment.referredBy || '').trim().toLowerCase() === 'self' ? 'white' : '#0f52ba',
                        fontSize: '10px', fontWeight: 900, cursor: 'pointer', letterSpacing: '0.3px' }}
                    >🏥 Self / walk-in</button>
                    {(editingAppointment.referredBy || '').trim().toLowerCase() === 'self' && (
                      <div style={{ marginTop: '8px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '7px', padding: '8px 11px', borderRadius: '10px', background: '#fff7ed', border: '1.5px solid #fed7aa' }}>
                          <span style={{ fontSize: '13px' }}>ℹ️</span>
                          <span style={{ fontSize: '10.5px', fontWeight: 800, color: '#9a3412', lineHeight: 1.4 }}>Self / walk-in — <b>not eligible for any referral commission</b>.</span>
                        </div>
                        <label style={{ fontSize: '9px', fontWeight: 900, color: '#64748b', letterSpacing: '0.5px', margin: '10px 0 5px', display: 'block' }}>DOCTOR FOR THIS VISIT <span style={{ fontWeight: 700, color: '#94a3b8' }}>· used on the report</span></label>
                        <input value={editingAppointment.referrerSupportedByDoctor || ''} onChange={e => setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: e.target.value })} placeholder="Doctor name"
                          style={{ width: '100%', padding: '10px 12px', borderRadius: '10px', border: '1.5px solid #dee2e6', fontSize: '13px', fontWeight: 600, background: '#f8fafc', boxSizing: 'border-box', outline: 'none' }} />
                      </div>
                    )}

                  </div>
                </div>

                {/* Selected existing referrer summary box */}
                {editingAppointment.referrerId && (editingAppointment.referredBy || '').trim().toLowerCase() !== 'self' && (
                  <div style={{ marginBottom: '15px', padding: '8px 11px', borderRadius: '10px', background: '#f0f7ff', border: '1px solid #dbeafe', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '9px', fontWeight: 900, padding: '2px 8px', borderRadius: '999px', background: editingAppointment.referrerIsDoctor !== false ? '#eff6ff' : '#fef3c7', color: editingAppointment.referrerIsDoctor !== false ? '#1d4ed8' : '#b45309' }}>{editingAppointment.referrerIsDoctor !== false ? '👨‍⚕️ Doctor' : '👤 Other person'}</span>
                      <span style={{ fontSize: '12px', fontWeight: 900, color: '#0f172a' }}>{editingAppointment.referredBy}</span>
                      {[editingAppointment.referrerSpecialty, editingAppointment.referrerDegree].filter(Boolean).length > 0 && (
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#64748b' }}>{[editingAppointment.referrerSpecialty, editingAppointment.referrerDegree].filter(Boolean).join(' · ')}</span>
                      )}
                      {editingAppointment.referrerAddress && (
                        <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#94a3b8' }}>📍 {editingAppointment.referrerAddress}</span>
                      )}
                    </div>
                    
                    {/* If an agent/"Other person" is selected, ALWAYS show their supporting doctor */}
                    {editingAppointment.referrerIsDoctor === false && (
                      <div style={{ marginTop: '4px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                        <label style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.5px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                          <span>👨‍⚕️</span> REFERRING DOCTOR <span style={{ color: '#e11d48' }}>*</span>
                        </label>
                        <div style={{ position: 'relative' }}>
                          <input 
                            value={editingAppointment.referrerSupportedByDoctor || ''} 
                            onChange={e => {
                              setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: e.target.value, referrerSupportedSpecialty: '', referrerSupportedDegree: '', referrerSupportedAddress: '' });
                              if (e.target.value.trim().length > 1) searchReferrers(e.target.value);
                              else setReferrers([]);
                            }} 
                            placeholder="Doctor name"
                            style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: `1.5px solid ${!String(editingAppointment.referrerSupportedByDoctor || '').trim() ? '#f59e0b' : '#dee2e6'}`, fontSize: '12px', fontWeight: 600, background: 'white', boxSizing: 'border-box', outline: 'none' }} 
                          />
                          {(() => {
                            const q = String(editingAppointment.referrerSupportedByDoctor || '').trim().toLowerCase();
                            if (q.length < 1) return null;
                            const matches = (referrers || [])
                              .filter(r => r.isDoctor !== false && (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                              .slice(0, 5);
                            if (matches.length === 0) return null;
                            return (
                              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40, background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 6px 18px rgba(15,23,42,0.12)', marginTop: '4px', maxHeight: '170px', overflowY: 'auto' }}>
                                {matches.map(d => (
                                  <div key={d.referrerId || d.name}
                                    onMouseDown={() => setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: d.name, referrerSupportedSpecialty: d.specialty || '', referrerSupportedDegree: d.degree || '', referrerSupportedAddress: d.address || '' })}
                                    style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                                    <div style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b' }}>{d.name}</div>
                                    {(d.specialty || d.degree) && (
                                      <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{[d.specialty, d.degree].filter(Boolean).join(' · ')}</div>
                                    )}
                                    {d.address && (
                                      <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px', fontWeight: 600 }}>📍 {d.address}</div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                          {(editingAppointment.referrerSupportedSpecialty || editingAppointment.referrerSupportedDegree || editingAppointment.referrerSupportedAddress) && (
                            <div style={{ padding: '6px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                              {(editingAppointment.referrerSupportedSpecialty || editingAppointment.referrerSupportedDegree) && (
                                <span style={{ fontSize: '10.5px', color: '#475569', fontWeight: 700 }}>{[editingAppointment.referrerSupportedSpecialty, editingAppointment.referrerSupportedDegree].filter(Boolean).join(' · ')}</span>
                              )}
                              {editingAppointment.referrerSupportedAddress && (
                                <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600 }}>📍 {editingAppointment.referrerSupportedAddress}</span>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Referral type — same payee-first choice as booking. Hidden for Self. */}
                {editingAppointment.referredBy?.trim() && String(editingAppointment.referredBy).trim().toLowerCase() !== 'self' && !editingAppointment.referrerId && (() => {
                  const refIsDoctor = editingAppointment.referrerIsDoctor !== false;
                  const inp = { width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '10px 14px', outline: 'none', color: '#1e293b', boxSizing: 'border-box' };
                  return (
                    <div style={{ marginBottom: '15px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                      <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569' }}>Who is the referral?</label>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {[{ k: true, icon: '👨‍⚕️', label: 'Doctor' }, { k: false, icon: '👤', label: 'Other person' }].map(opt => {
                          const active = refIsDoctor === opt.k;
                          return (
                            <button key={String(opt.k)} type="button"
                              onClick={() => setEditingAppointment({ ...editingAppointment, referrerIsDoctor: opt.k })}
                              style={{ flex: 1, padding: '12px 10px', borderRadius: '12px', border: `1.5px solid ${active ? '#0f52ba' : '#e2e8f0'}`, background: active ? '#eff6ff' : 'white', color: active ? '#0f52ba' : '#64748b', fontSize: '12px', fontWeight: 800, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                              <span style={{ fontSize: '18px' }}>{opt.icon}</span>{opt.label}
                            </button>
                          );
                        })}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <input type="tel" placeholder="Mobile (optional)" value={editingAppointment.referrerContact || ''}
                          onChange={e => setEditingAppointment({ ...editingAppointment, referrerContact: e.target.value.replace(/\D/g, '').slice(0, 10) })} style={{ ...inp, flex: 1 }} />
                        <input type="email" placeholder="Email (optional)" value={editingAppointment.referrerEmail || ''}
                          onChange={e => setEditingAppointment({ ...editingAppointment, referrerEmail: e.target.value })} style={{ ...inp, flex: 1 }} />
                      </div>
                      {refIsDoctor ? (
                        <div style={{ display: 'flex', gap: '8px' }}>
                          <input type="text" placeholder="Speciality (optional)" value={editingAppointment.referrerSpecialty || ''}
                            onChange={e => setEditingAppointment({ ...editingAppointment, referrerSpecialty: e.target.value })} style={{ ...inp, flex: 1 }} />
                          <input type="text" placeholder="Degree (optional)" value={editingAppointment.referrerDegree || ''}
                            onChange={e => setEditingAppointment({ ...editingAppointment, referrerDegree: e.target.value })} style={{ ...inp, flex: 1 }} />
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', padding: '12px', borderRadius: '12px', border: '1.5px dashed #bfdbfe', background: '#f5f9ff' }}>
                          <div style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.6px', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <span>👨‍⚕️</span> Referring doctor
                          </div>
                          <div style={{ position: 'relative' }}>
                            <input type="text" placeholder="Supported by doctor — search or type name" value={editingAppointment.referrerSupportedByDoctor || ''}
                              onChange={e => {
                                setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: e.target.value, referrerSupportedSpecialty: '', referrerSupportedDegree: '', referrerSupportedAddress: '' });
                                if (e.target.value.trim().length > 1) searchReferrers(e.target.value);
                                else setReferrers([]);
                              }} style={inp} />
                            {(() => {
                              const q = String(editingAppointment.referrerSupportedByDoctor || '').trim().toLowerCase();
                              if (q.length < 1) return null;
                              const matches = (referrers || [])
                                .filter(r => r.isDoctor !== false && (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                                .slice(0, 5);
                              if (matches.length === 0) return null;
                              return (
                                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40, background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 6px 18px rgba(15,23,42,0.12)', marginTop: '4px', maxHeight: '170px', overflowY: 'auto' }}>
                                  {matches.map(d => (
                                    <div key={d.referrerId || d.name}
                                      onMouseDown={() => setEditingAppointment({ ...editingAppointment, referrerSupportedByDoctor: d.name, referrerSupportedSpecialty: d.specialty || '', referrerSupportedDegree: d.degree || '', referrerSupportedAddress: d.address || '' })}
                                      style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                                      <div style={{ fontSize: '12px', fontWeight: 800, color: '#1e293b' }}>{d.name}</div>
                                      {(d.specialty || d.degree) && (
                                        <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{[d.specialty, d.degree].filter(Boolean).join(' · ')}</div>
                                      )}
                                      {d.address && (
                                        <div style={{ fontSize: '10px', color: '#94a3b8', marginTop: '2px', fontWeight: 600 }}>📍 {d.address}</div>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              );
                            })()}
                            {editingAppointment.referrerSupportedAddress && (
                              <div style={{ padding: '6px 10px', background: '#f8fafc', borderRadius: '6px', border: '1px solid #e2e8f0', marginTop: '6px', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                <span style={{ fontSize: '10px', color: '#94a3b8', fontWeight: 600 }}>📍 {editingAppointment.referrerSupportedAddress}</span>
                              </div>
                            )}
                          </div>
                          <div style={{ display: 'flex', gap: '8px' }}>
                            <input type="text" placeholder="Doctor speciality (optional)" value={editingAppointment.referrerSupportedSpecialty || ''}
                              onChange={e => setEditingAppointment({ ...editingAppointment, referrerSupportedSpecialty: e.target.value })} style={{ ...inp, flex: 1 }} />
                            <input type="text" placeholder="Doctor degree (optional)" value={editingAppointment.referrerSupportedDegree || ''}
                              onChange={e => setEditingAppointment({ ...editingAppointment, referrerSupportedDegree: e.target.value })} style={{ ...inp, flex: 1 }} />
                          </div>
                        </div>
                      )}
                      {/* Address / clinic — editable (parity with booking). */}
                      <input type="text" placeholder="Address / clinic (optional)" value={editingAppointment.referrerAddress || ''}
                        onChange={e => setEditingAppointment({ ...editingAppointment, referrerAddress: e.target.value })} style={inp} />
                    </div>
                  );
                })()}

                <div style={{ marginBottom: '15px' }}>
                  <label style={{ fontSize: '11px', fontWeight: 800, color: '#475569', display: 'block', marginBottom: '8px' }}>Clinical Notes</label>
                  <textarea placeholder="Any additional context..." value={editingAppointment.notes || ''} onChange={e => setEditingAppointment({...editingAppointment, notes: e.target.value})} style={{ width: '100%', border: '1px solid #e2e8f0', borderRadius: '12px', background: '#f8fafc', fontSize: '13px', fontWeight: 700, padding: '12px 16px', outline: 'none', color: '#1e293b', minHeight: '80px', resize: 'vertical' }} />
                </div>
              </div>

              {/* Edit-drawer summary footer.
                  Mirrors the booking briefing so the user can verify the
                  whole visit (every service, total bill, total referral
                  cut, who / when / priority) right above the Save action
                  without scrolling back through the form. The primary
                  line is whatever's currently in the input fields at the
                  top; secondary lines come from editServices. */}
              {(() => {
                const _draftHasService = !!String(editingAppointment.service || '').trim();
                const _draftAmount = _draftHasService ? (Number(editingAppointment.amount) || 0) : 0;
                const _draftCut    = _draftHasService ? (Number(editingAppointment.referralCutValue) || 0) : 0;
                const _linesAmount = (editServices || []).reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
                const _linesCut    = (editServices || []).reduce((acc, l) => acc + (Number(l.referralCutValue) || 0), 0);
                const _totalAmount = _linesAmount + _draftAmount;
                const _totalCut    = _linesCut    + _draftCut;
                const _summaryLines = [
                  ...(_draftHasService ? [{
                    serviceName:      String(editingAppointment.service || '').trim(),
                    modality:         String(editingAppointment.modality || '').trim().toUpperCase(),
                    amount:           _draftAmount,
                    referralCutValue: _draftCut,
                    _isPrimary:       true,
                    _hasExistingId:   !!editingAppointment._primaryServiceId,
                  }] : []),
                  ...(editServices || []).map(l => ({
                    serviceName:      l.serviceName,
                    modality:         (l.modality || '').toUpperCase(),
                    amount:           Number(l.amount) || 0,
                    referralCutValue: Number(l.referralCutValue) || 0,
                    _isPrimary:       false,
                    _hasExistingId:   !!l.id,
                  })),
                ];

                // Resolve the scheduled date in YYYY-MM-DD form for the
                // header tile. dateTime may be ISO with or without a T.
                const _dateStr = (() => {
                  const raw = editingAppointment.dateTime || editingAppointment.date || '';
                  if (!raw) return '-';
                  const m = String(raw).match(/^(\d{4}-\d{2}-\d{2})/);
                  return m ? m[1] : raw;
                })();

                return (
                  <div style={{
                    background: '#f0f4ff', padding: '12px 14px', borderRadius: '12px',
                    border: '1px solid #dde5f5', marginBottom: '10px',
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                      <div style={{ fontSize: '8px', fontWeight: 950, color: '#0f52ba', textTransform: 'uppercase', letterSpacing: '1.2px' }}>
                        Visit summary before saving
                      </div>
                      {_summaryLines.length > 1 && (
                        <span style={{
                          fontSize: '8px', fontWeight: 950, letterSpacing: '0.3px',
                          color: 'white', background: '#0f52ba',
                          padding: '2px 7px', borderRadius: '999px',
                        }}>{_summaryLines.length} services</span>
                      )}
                    </div>

                    {/* Who / when / priority context. */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', marginBottom: '10px' }}>
                      <div>
                        <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>PATIENT</span>
                        <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#1a1a2e' }}>
                          {editingAppointment.patientName || '-'}
                        </div>
                      </div>
                      <div>
                        <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>SPECIALIST</span>
                        <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#1a1a2e' }}>
                          {editingAppointment.doctor || 'Unassigned'}
                        </div>
                      </div>
                      <div>
                        <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>SCHEDULED DATE</span>
                        <div style={{ fontWeight: 800, fontSize: '10.5px', color: '#0f52ba' }}>
                          {_dateStr}
                        </div>
                      </div>
                      <div>
                        <span style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px' }}>PRIORITY</span>
                        <div style={{
                          fontWeight: 900, fontSize: '10.5px',
                          color: editingAppointment.priority === 'STAT' ? '#dc2626'
                               : editingAppointment.priority === 'URGENT' ? '#d97706'
                               : '#1a1a2e',
                        }}>
                          {editingAppointment.priority || 'ROUTINE'}
                        </div>
                      </div>
                    </div>

                    {/* Services & billing block — same gradient totals
                        row as the booking briefing so the two flows look
                        consistent. */}
                    <div>
                      <div style={{ fontSize: '8px', color: '#888', fontWeight: 700, letterSpacing: '0.4px', marginBottom: '6px' }}>
                        SERVICES & BILLING
                      </div>
                      {_summaryLines.length === 0 ? (
                        <div style={{ fontSize: '10px', color: '#94a3b8', fontStyle: 'italic', padding: '6px 0' }}>
                          No services on this visit yet.
                        </div>
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                          {_summaryLines.map((line, idx) => (
                            <div key={idx} style={{
                              display: 'flex', alignItems: 'center', gap: '8px',
                              padding: '6px 8px', borderRadius: '8px',
                              background: 'white', border: '1px solid #e9eef7',
                            }}>
                              <span style={{
                                flexShrink: 0,
                                fontSize: '8px', fontWeight: 950, letterSpacing: '0.4px',
                                color: '#0f52ba',
                                background: '#eff6ff',
                                padding: '2px 6px', borderRadius: '5px',
                                border: '1px solid #dbeafe',
                              }}>{line.modality || 'OT'}</span>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: '10.5px', fontWeight: 800, color: '#1a1a2e', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                    {line.serviceName}
                                  </span>
                                  {line._isPrimary && (
                                    <span title="The primary service drives the worklist's headline modality" style={{
                                      flexShrink: 0,
                                      fontSize: '7.5px', fontWeight: 900, letterSpacing: '0.4px',
                                      color: '#0f52ba', background: '#e0e7ff',
                                      padding: '1px 5px', borderRadius: '999px',
                                    }}>PRIMARY</span>
                                  )}
                                  {!line._isPrimary && line._hasExistingId && (
                                    <span title="Already-saved line — will be updated, not recreated" style={{
                                      flexShrink: 0,
                                      fontSize: '7.5px', fontWeight: 900, letterSpacing: '0.4px',
                                      color: '#047857', background: '#d1fae5',
                                      padding: '1px 5px', borderRadius: '999px',
                                    }}>SAVED</span>
                                  )}
                                  {!line._isPrimary && !line._hasExistingId && (
                                    <span title="New line — will be added on save" style={{
                                      flexShrink: 0,
                                      fontSize: '7.5px', fontWeight: 900, letterSpacing: '0.4px',
                                      color: '#7c3aed', background: '#ede9fe',
                                      padding: '1px 5px', borderRadius: '999px',
                                    }}>NEW</span>
                                  )}
                                </div>
                                {Number(line.referralCutValue) > 0 && (
                                  <div style={{ fontSize: '8px', fontWeight: 800, color: '#e67e22', marginTop: '1px' }}>
                                    {`Referral cut · ₹${Number(line.referralCutValue).toLocaleString()}`}
                                  </div>
                                )}
                              </div>
                              <div style={{ fontSize: '11px', fontWeight: 900, color: '#0f52ba', flexShrink: 0 }}>
                                {`₹${Number(line.amount || 0).toLocaleString()}`}
                              </div>
                            </div>
                          ))}

                          <div style={{
                            display: 'flex', alignItems: 'center', gap: '10px',
                            padding: '8px 10px', borderRadius: '8px',
                            background: 'linear-gradient(135deg, #0f52ba 0%, #1e3a8a 100%)',
                            color: 'white',
                            marginTop: '2px',
                          }}>
                            <div style={{ flex: 1, fontSize: '9px', fontWeight: 950, letterSpacing: '0.6px', textTransform: 'uppercase', opacity: 0.85 }}>
                              Total bill
                            </div>
                            <div style={{ textAlign: 'right' }}>
                              <div style={{ fontSize: '13px', fontWeight: 950, letterSpacing: '0.1px' }}>
                                {`₹${_totalAmount.toLocaleString()}`}
                              </div>
                              {_totalCut > 0 && (
                                <div style={{ fontSize: '8.5px', fontWeight: 900, color: '#fcd34d', marginTop: '1px', letterSpacing: '0.3px' }}>
                                  {`Total referral cut · ₹${_totalCut.toLocaleString()}`}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

            </div>
            </form>

          {/* Footer */}
          <div style={{ padding:'16px 24px', borderTop:'1px solid #e8edf2', display:'flex', gap:'10px', background:'white', flexShrink:0 }}>
            <button
              type="button"
              onClick={() => { setIsEditingOpen(false); setEditServices([]); }}
              style={{ flex:1, padding:'11px', borderRadius:'10px', border:'1.5px solid #e2e8f0', background:'white', fontWeight:700, fontSize:'13px', cursor:'pointer', color:'#475569' }}
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => handleEditAppointment()}
              disabled={isSavingEdit}
              style={{ flex:2, padding:'11px', borderRadius:'10px', border:'none', background:`linear-gradient(135deg,#0a1628,#1e3a5f)`, color:'white', fontWeight:800, fontSize:'13px', cursor:isSavingEdit?'wait':'pointer', opacity:isSavingEdit?0.6:1, boxShadow:'0 4px 14px rgba(10,22,40,0.25)' }}
            >
              {isSavingEdit ? 'Saving…' : 'Save Modifications'}
            </button>
          </div>

          {/* Reschedule-to-future refund choice (paid/arrived visit). */}
          {futureRefundModal && (
            <div onClick={() => setFutureRefundModal(false)} style={{ position:'fixed', inset:0, background:'rgba(8,12,30,0.55)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:100001, padding:'20px' }}>
              <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:'420px', background:'white', borderRadius:'18px', overflow:'hidden', boxShadow:'0 30px 70px -15px rgba(0,0,0,0.45)' }}>
                <div style={{ padding:'18px 22px', background:'linear-gradient(135deg,#0a1628,#1e3a5f)', color:'white' }}>
                  <div style={{ fontSize:'10px', fontWeight:950, letterSpacing:'1.5px', opacity:0.75 }}>MOVING TO A FUTURE DATE</div>
                  <div style={{ fontSize:'16px', fontWeight:950, marginTop:'4px' }}>Return the collected payment</div>
                </div>
                <div style={{ padding:'20px 22px' }}>
                  <div style={{ fontSize:'12.5px', fontWeight:600, color:'#475569', lineHeight:1.55, marginBottom:'16px' }}>
                    This visit is moving to a future date, so its bill is voided and it will re-bill on the new arrival. How should any money already collected be returned?
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:'10px' }}>
                    <button type="button" onClick={() => { setFutureRefundModal(false); handleEditAppointment('WALLET'); }}
                      style={{ padding:'13px', borderRadius:'12px', border:'1px solid #bfdbfe', background:'#eff6ff', color:'#1d4ed8', fontSize:'12.5px', fontWeight:950, cursor:'pointer', textAlign:'left' }}>
                      💳 Hold as credit (carry forward / refundable later)
                    </button>
                    <button type="button" onClick={() => { setFutureRefundModal(false); handleEditAppointment('CASH'); }}
                      style={{ padding:'13px', borderRadius:'12px', border:'1px solid #bbf7d0', background:'#f0fdf4', color:'#166534', fontSize:'12.5px', fontWeight:950, cursor:'pointer', textAlign:'left' }}>
                      💵 Refund as cash now
                    </button>
                    <button type="button" onClick={() => setFutureRefundModal(false)}
                      style={{ padding:'11px', borderRadius:'12px', border:'1px solid #e2e8f0', background:'white', color:'#64748b', fontSize:'12px', fontWeight:900, cursor:'pointer' }}>
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Overpayment refund choice — a removed/shrunk PAID service left the
              bill overpaid. Operator picks how to return the excess; the edit then
              re-submits with that mode and the server moves it to the credit ledger. */}
          {overpayRefundModal.open && (
            <div onClick={() => setOverpayRefundModal({ open: false, amount: 0 })} style={{ position:'fixed', inset:0, background:'rgba(8,12,30,0.55)', backdropFilter:'blur(4px)', display:'flex', alignItems:'center', justifyContent:'center', zIndex:100001, padding:'20px' }}>
              <div onClick={e => e.stopPropagation()} style={{ width:'100%', maxWidth:'420px', background:'white', borderRadius:'18px', overflow:'hidden', boxShadow:'0 30px 70px -15px rgba(0,0,0,0.45)' }}>
                <div style={{ padding:'18px 22px', background:'linear-gradient(135deg,#0a1628,#1e3a5f)', color:'white' }}>
                  <div style={{ fontSize:'10px', fontWeight:950, letterSpacing:'1.5px', opacity:0.75 }}>SERVICE REMOVED · BILL OVERPAID</div>
                  <div style={{ fontSize:'16px', fontWeight:950, marginTop:'4px' }}>Return ₹{(overpayRefundModal.amount || 0).toLocaleString()} to the patient</div>
                </div>
                <div style={{ padding:'20px 22px' }}>
                  <div style={{ fontSize:'12.5px', fontWeight:600, color:'#475569', lineHeight:1.55, marginBottom:'16px' }}>
                    Removing this service drops the bill below what the patient has already paid, leaving <b>₹{(overpayRefundModal.amount || 0).toLocaleString()}</b> overpaid. How should the excess be returned?
                  </div>
                  <div style={{ display:'flex', flexDirection:'column', gap:'10px' }}>
                    <button type="button" onClick={() => { setOverpayRefundModal({ open: false, amount: 0 }); handleEditAppointment('WALLET'); }}
                      style={{ padding:'13px', borderRadius:'12px', border:'1px solid #bfdbfe', background:'#eff6ff', color:'#1d4ed8', fontSize:'12.5px', fontWeight:950, cursor:'pointer', textAlign:'left' }}>
                      💳 Hold as credit (carry forward / refundable later)
                    </button>
                    <button type="button" onClick={() => { setOverpayRefundModal({ open: false, amount: 0 }); handleEditAppointment('CASH'); }}
                      style={{ padding:'13px', borderRadius:'12px', border:'1px solid #bbf7d0', background:'#f0fdf4', color:'#166534', fontSize:'12.5px', fontWeight:950, cursor:'pointer', textAlign:'left' }}>
                      💵 Refund as cash now
                    </button>
                    <button type="button" onClick={() => setOverpayRefundModal({ open: false, amount: 0 })}
                      style={{ padding:'11px', borderRadius:'12px', border:'1px solid #e2e8f0', background:'white', color:'#64748b', fontSize:'12px', fontWeight:900, cursor:'pointer' }}>
                      Cancel
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

        </div>
      </div>
    );
  };


  // ============================================================
  //  VIEW MODAL — every detail of one visit at a glance (read-only)
  // ============================================================
  const renderViewModal = () => {
    const app = viewAppointment;
    if (!app) return null;

    const lines = getServiceLines(app);
    const billTotal = lines.length > 0
      ? lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0)
      : (Number(app.totalAmount) || Number(app.amount) || 0);
    const refCut = lines.length > 0
      ? lines.reduce((acc, l) => acc + (Number(l.referralCutValue) || 0), 0)
      : (Number(app.referralCutValue) || 0);

    // Resolve the referral from the partner list so we can show its type,
    // contact and the referring-doctor profile (which, for an agent, lives
    // on the doctor's own record).
    const ref = (referrers || []).find(r => (r.name || '').toLowerCase() === (app.referredBy || '').toLowerCase());
    const refIsDoctor = ref ? ref.isDoctor !== false : true;
    const refContact = ref?.contact || app.referredContact || '';
    const refEmail = ref?.email || '';
    const supportedDoc = ref?.supportedByDoctor || '';
    const supportDocRec = (!refIsDoctor && supportedDoc)
      ? (referrers || []).find(r => r.isDoctor !== false && (r.name || '').toLowerCase() === supportedDoc.toLowerCase())
      : null;
    const docSpecialty = refIsDoctor ? (ref?.specialty || '') : (supportDocRec?.specialty || '');
    const docDegree = refIsDoctor ? (ref?.degree || '') : (supportDocRec?.degree || '');

    const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' }) : '';
    const fmtTime = (d) => d ? new Date(d).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true }) : '';

    const statusColor = ({
      BOOKED: '#64748b', CONFIRMED: '#0f52ba', ARRIVED: '#0891b2', IN_PROGRESS: '#7c3aed',
      SCANNED: '#0d9488', REPORTING: '#d97706', REPORTED: '#16a34a', DELIVERED: '#16a34a',
      COMPLETED: '#16a34a', CANCELLED: '#e11d48',
    }[String(app.status || '').toUpperCase()] || '#64748b');

    const accentFor = (m) => ({
      'X-RAY': '#10b981', CT: '#3b82f6', MRI: '#8b5cf6', ULTRASOUND: '#06b6d4', USG: '#06b6d4',
      MAMMOGRAPHY: '#ec4899', MG: '#ec4899', DEXA: '#f59e0b', PET: '#f97316', NUCLEAR: '#84cc16',
    }[String(m || '').toUpperCase()] || '#64748b');

    const lbl = { fontSize: '9px', fontWeight: 800, color: '#94a3b8', letterSpacing: '0.5px', textTransform: 'uppercase', marginBottom: '2px' };
    const val = { fontSize: '13px', fontWeight: 800, color: '#1e293b', wordBreak: 'break-word' };
    const sectionTitle = { fontSize: '10px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.7px', textTransform: 'uppercase', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' };
    const card = { background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '14px', padding: '16px', marginBottom: '14px' };

    const Field = ({ label, value }) => (
      <div style={{ flex: 1, minWidth: '120px' }}>
        <div style={lbl}>{label}</div>
        <div style={val}>{value || <span style={{ color: '#cbd5e1', fontWeight: 700 }}>—</span>}</div>
      </div>
    );

    return (
      <div className="modal-overlay" onClick={() => setViewAppointment(null)} style={{ background: 'rgba(15,23,42,0.55)', backdropFilter: 'blur(2px)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'fixed', inset: 0, padding: '20px' }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '560px', maxWidth: '100%', maxHeight: '90vh', overflowY: 'auto', background: 'white', borderRadius: '18px', boxShadow: '0 24px 70px rgba(0,0,0,0.4)' }}>
          {/* Header */}
          <div style={{ padding: '20px 22px', background: 'linear-gradient(135deg, #0a1628 0%, #0f52ba 100%)', color: 'white', position: 'sticky', top: 0, zIndex: 2 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '8px', fontWeight: 800, opacity: 0.7, letterSpacing: '1px' }}>VISIT DETAILS · {app.displayId || ''}</div>
                <div style={{ fontSize: '19px', fontWeight: 950, marginTop: '3px', wordBreak: 'break-word' }}>{String(app.patientName || 'Unknown').toUpperCase()}</div>
                <div style={{ fontSize: '11px', fontWeight: 700, opacity: 0.85, marginTop: '3px' }}>
                  {[app.patientAge && `${app.patientAge} yrs`, app.patientGender].filter(Boolean).join(' · ')}
                </div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '8px' }}>
                <button onClick={() => setViewAppointment(null)} style={{ background: 'rgba(255,255,255,0.15)', border: 'none', color: 'white', fontSize: '16px', cursor: 'pointer', width: '30px', height: '30px', borderRadius: '8px', lineHeight: 1 }}>✕</button>
                <span style={{ background: 'white', color: statusColor, fontSize: '10px', fontWeight: 900, padding: '4px 10px', borderRadius: '999px', letterSpacing: '0.5px' }}>
                  {String(app.status || 'BOOKED').replace(/_/g, ' ')}
                </span>
                {app.dailyTokenNumber != null && (
                  <span style={{ fontSize: '10px', fontWeight: 800, opacity: 0.9 }}>TOKEN {formatToken(app.dailyTokenNumber)}</span>
                )}
              </div>
            </div>
          </div>

          <div style={{ padding: '18px 20px' }}>
            {/* Patient & contact */}
            <div style={card}>
              <div style={sectionTitle}><span>🧑</span> Patient</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
                <Field label="Mobile" value={app.mobile} />
                <Field label="Patient ID" value={app.patientIdentifier || app.ptid || ''} />
                <Field label="Priority" value={String(app.priority || 'ROUTINE')} />
                <Field label="Address" value={[app.address, app.village, app.block, app.district].filter(Boolean).join(', ')} />
              </div>
            </div>

            {/* Visit */}
            <div style={card}>
              <div style={sectionTitle}><span>📅</span> Visit</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px' }}>
                <Field label="Scheduled" value={app.dateTime ? `${fmtDate(app.dateTime)} · ${fmtTime(app.dateTime)}` : ''} />
                <Field label="Lead specialist" value={app.doctor} />
                <Field label="Arrived" value={app.arrivedAt ? `${fmtDate(app.arrivedAt)} · ${fmtTime(app.arrivedAt)}` : 'Not arrived yet'} />
              </div>
            </div>

            {/* Services */}
            <div style={card}>
              <div style={{ ...sectionTitle, justifyContent: 'space-between', display: 'flex' }}>
                <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><span>🩻</span> Services</span>
                <span style={{ fontSize: '10px', fontWeight: 900, color: '#0f172a' }}>{lines.length || 1} item{(lines.length || 1) === 1 ? '' : 's'}</span>
              </div>
              {(lines.length > 0 ? lines : [{ modality: app.modality, serviceName: app.service, amount: app.totalAmount || app.amount, status: app.status }]).map((l, idx) => (
                <div key={l.id || idx} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 0', borderTop: idx === 0 ? 'none' : '1px solid #e2e8f0' }}>
                  <span style={{ fontSize: '8px', fontWeight: 900, color: 'white', background: accentFor(l.modality), padding: '3px 7px', borderRadius: '5px', letterSpacing: '0.4px' }}>{l.modality || 'OT'}</span>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#1e293b', flex: 1, minWidth: 0 }}>{l.serviceName || '—'}</span>
                  {l.status && <span style={{ fontSize: '8px', fontWeight: 800, color: '#64748b' }}>{String(l.status).replace(/_/g, ' ')}</span>}
                  <span style={{ fontSize: '12px', fontWeight: 900, color: '#0f172a' }}>₹{(Number(l.amount) || 0).toLocaleString()}</span>
                </div>
              ))}
            </div>

            {/* Referral */}
            {app.referredBy?.trim() && (
              <div style={card}>
                <div style={sectionTitle}><span>{refIsDoctor ? '👨‍⚕️' : '👤'}</span> Referral · {refIsDoctor ? 'Doctor' : 'Other person'}</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', marginBottom: (docSpecialty || docDegree || supportedDoc) ? '12px' : 0 }}>
                  <Field label="Referred by" value={app.referredBy} />
                  <Field label="Contact" value={refContact} />
                  <Field label="Email" value={refEmail} />
                </div>
                {!refIsDoctor && supportedDoc && (
                  <div style={{ paddingTop: '12px', borderTop: '1px dashed #cbd5e1' }}>
                    <div style={{ ...lbl, color: '#0f52ba' }}>👨‍⚕️ Referring doctor</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', marginTop: '6px' }}>
                      <Field label="Name" value={supportedDoc} />
                      <Field label="Speciality" value={docSpecialty} />
                      <Field label="Degree" value={docDegree} />
                    </div>
                  </div>
                )}
                {refIsDoctor && (docSpecialty || docDegree) && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', paddingTop: '12px', borderTop: '1px dashed #cbd5e1' }}>
                    <Field label="Speciality" value={docSpecialty} />
                    <Field label="Degree" value={docDegree} />
                  </div>
                )}
              </div>
            )}

            {/* Billing */}
            <div style={{ ...card, background: '#eff6ff', border: '1px solid #bfdbfe', marginBottom: app.notes?.trim() ? '14px' : 0 }}>
              <div style={sectionTitle}><span>💳</span> Billing</div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={lbl}>Total bill</div>
                  <div style={{ fontSize: '22px', fontWeight: 950, color: '#0f172a' }}>₹{billTotal.toLocaleString()}</div>
                </div>
                <div style={{ textAlign: 'right' }}>
                  <div style={lbl}>Referral cut</div>
                  <div style={{ fontSize: '15px', fontWeight: 900, color: '#0f52ba' }}>₹{refCut.toLocaleString()}</div>
                </div>
              </div>
            </div>

            {/* Notes */}
            {app.notes?.trim() && (
              <div style={card}>
                <div style={sectionTitle}><span>📝</span> Clinical notes</div>
                <div style={{ fontSize: '12px', fontWeight: 600, color: '#334155', lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{app.notes}</div>
              </div>
            )}
            {/* Who changed what on this visit (audit trail, plain words). */}
            {(app.appointmentId || app.id) && <ChangeHistory kind="visit" id={app.appointmentId || app.id} />}
          </div>

          {/* Footer actions */}
          <div style={{ position: 'sticky', bottom: 0, background: 'white', borderTop: '1px solid #e2e8f0', padding: '14px 20px', display: 'flex', gap: '10px' }}>
            <button onClick={() => { setViewAppointment(null); handlePrintToken(app); }} style={{ flex: 1, padding: '12px', borderRadius: '12px', border: '1px solid #e2e8f0', background: '#f8fafc', fontSize: '12px', fontWeight: 800, color: '#475569', cursor: 'pointer' }}>🖨️ Print token</button>
            <button onClick={() => setViewAppointment(null)} style={{ flex: 1, padding: '12px', borderRadius: '12px', border: 'none', background: '#0f52ba', fontSize: '12px', fontWeight: 800, color: 'white', cursor: 'pointer' }}>Close</button>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================
  //  NATIVE ANDROID MOBILE TOKEN PASS ACTIVITY
  // ============================================================
  const renderMobileAndroidTokenModal = () => {
    if (!tokenPrintData) return null;

    const tokenVal = (tokenPrintData.tokenNo ?? tokenPrintData.dailyTokenNumber) != null
      ? formatToken(tokenPrintData.tokenNo ?? tokenPrintData.dailyTokenNumber)
      : null;
    const lines = getServiceLines(tokenPrintData);
    const totalAmount = lines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
    const patientName = (tokenPrintData.patientName || 'Patient').toUpperCase();
    const patientId = tokenPrintData.patientIdentifier || tokenPrintData.ptid || tokenPrintData.patientId || '—';
    const clinicName = activeCenter?.name || activeCenter?.hospitalName || '1RAD DIAGNOSTICS';
    const shareUrl = tokenPrintQrUrl || (typeof window !== 'undefined' ? `${window.location.origin}/track/${tokenPrintData.appointmentId || tokenPrintData.id}` : '');

    const handleWhatsAppShare = () => {
      const msg = `🏥 *${clinicName}*\n\nHello *${patientName}*, your visit is confirmed!\n\n🎟️ *TODAY'S TOKEN NO: ${tokenVal || 'ISSUED ON ARRIVAL'}*\n🆔 Patient ID: ${patientId}\n📅 Date: ${new Date(tokenPrintData.dateTime || Date.now()).toLocaleDateString('en-GB')}\n🩺 Modality: ${tokenPrintData.modality || 'OT'}\n\n🔗 *Live Report Tracking Link:*\n${shareUrl}\n\nThank you for choosing us!`;
      const phone = (tokenPrintData.mobile || '').replace(/\D/g, '');
      if (phone && phone.length >= 10) {
        window.open(`https://wa.me/91${phone.slice(-10)}?text=${encodeURIComponent(msg)}`, '_blank');
      } else {
        window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank');
      }
    };

    const handleCopyLink = () => {
      if (navigator.clipboard && shareUrl) {
        navigator.clipboard.writeText(shareUrl);
        showNotif('success', 'LINK COPIED', 'Tracking URL copied to clipboard! Share it with the patient.');
      } else {
        showNotif('info', 'TRACKING URL', shareUrl || 'No tracking URL generated yet.');
      }
    };

    return (
      <div className="android-booking-activity" style={{ zIndex: 100000 }}>
        {/* Top App Bar */}
        <div className="android-booking-topbar">
          <button
            type="button"
            className="android-booking-back-btn"
            onClick={() => setTokenPrintData(null)}
            title="Close"
          >✕</button>
          <div className="android-booking-title-area">
            <div className="android-booking-title">Digital Queue Pass</div>
            <div className="android-booking-subtitle">
              ID: {patientId} • 1-Tap PWA Pass
            </div>
          </div>
          <span className={`android-sync-badge ${isOnline ? 'online' : 'offline'}`}>
            {isOnline ? '🟢 LIVE TOKEN' : '📴 OFFLINE'}
          </span>
        </div>

        {/* Scrollable Content Body */}
        <div className="android-booking-body">
          {/* Card 1: VIP Token Banner */}
          <div className="android-card" style={{ background: 'linear-gradient(135deg, #0a1628 0%, #1e3a8a 100%)', color: 'white', border: '1px solid #3b82f6', position: 'relative', overflow: 'hidden', padding: '22px 18px', textAlign: 'center' }}>
            <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '4px', background: 'linear-gradient(90deg, #38bdf8, #818cf8, #34d399)' }} />
            <div style={{ fontSize: '11px', fontWeight: 900, color: '#93c5fd', letterSpacing: '2px', textTransform: 'uppercase' }}>
              {clinicName}
            </div>
            <div style={{ fontSize: '9px', fontWeight: 800, color: '#cbd5e1', letterSpacing: '1px', marginTop: '2px', marginBottom: '14px' }}>
              DIAGNOSTIC QUEUE PASS
            </div>

            {tokenVal ? (
              <div style={{ margin: '10px 0 14px' }}>
                <div style={{ fontSize: '10px', fontWeight: 950, color: '#38bdf8', letterSpacing: '1.5px', marginBottom: '4px' }}>TODAY&apos;S TOKEN NO</div>
                <div style={{ fontSize: '64px', fontWeight: 950, color: '#ffffff', lineHeight: 1, fontVariantNumeric: 'tabular-nums', textShadow: '0 4px 16px rgba(56,189,248,0.4)' }}>
                  {tokenVal}
                </div>
              </div>
            ) : (
              <div style={{ margin: '16px 0', padding: '12px', background: 'rgba(245, 158, 11, 0.15)', border: '1.5px dashed #f59e0b', borderRadius: '14px' }}>
                <div style={{ fontSize: '13px', fontWeight: 900, color: '#fbbf24' }}>⏳ TOKEN ISSUED ON ARRIVAL</div>
                <div style={{ fontSize: '11px', color: '#fde68a', marginTop: '4px', lineHeight: 1.4 }}>
                  Mark this patient as ARRIVED at reception to generate a sequential Token Number.
                </div>
              </div>
            )}

            <div style={{ display: 'inline-block', padding: '5px 12px', borderRadius: '999px', background: 'rgba(255,255,255,0.1)', backdropFilter: 'blur(4px)', fontSize: '11px', fontWeight: 900, color: '#e0f2fe' }}>
              ⚡ PWA Low-Bandwidth Verified
            </div>
          </div>

          {/* Card 2: 1-Tap Mobile Actions */}
          <div className="android-card" style={{ padding: '14px' }}>
            <div style={{ fontSize: '10px', fontWeight: 900, color: '#64748b', letterSpacing: '0.8px', marginBottom: '10px' }}>
              ⚡ INSTANT MOBILE ACTIONS (1-TAP)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <button
                type="button"
                onClick={handleWhatsAppShare}
                style={{ padding: '14px 10px', borderRadius: '14px', border: 'none', background: '#16a34a', color: 'white', fontWeight: 900, fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', boxShadow: '0 6px 16px rgba(22,163,74,0.3)' }}
              >
                <span style={{ fontSize: '18px' }}>💬</span> WhatsApp Pass
              </button>
              <button
                type="button"
                onClick={handleCopyLink}
                style={{ padding: '14px 10px', borderRadius: '14px', border: '1.5px solid #0f52ba', background: '#eff6ff', color: '#0f52ba', fontWeight: 900, fontSize: '13px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              >
                <span style={{ fontSize: '18px' }}>🔗</span> Copy Link
              </button>
              {tokenPrintData.mobile ? (
                <a
                  href={`tel:${tokenPrintData.mobile}`}
                  style={{ padding: '12px 10px', borderRadius: '14px', border: '1.5px solid #e2e8f0', background: '#f8fafc', color: '#1e293b', fontWeight: 900, fontSize: '12px', textDecoration: 'none', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                >
                  <span style={{ fontSize: '16px' }}>📞</span> Call Patient
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  style={{ padding: '12px 10px', borderRadius: '14px', border: '1px solid #f1f5f9', background: '#f8fafc', color: '#94a3b8', fontWeight: 800, fontSize: '12px' }}
                >
                  📞 No Mobile
                </button>
              )}
              <button
                type="button"
                onClick={() => window.print()}
                style={{ padding: '12px 10px', borderRadius: '14px', border: '1.5px solid #e2e8f0', background: '#f8fafc', color: '#1e293b', fontWeight: 900, fontSize: '12px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
              >
                <span style={{ fontSize: '16px' }}>🖨️</span> System Print
              </button>
            </div>
          </div>

          {/* Card 3: Patient Overview */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">👤 PATIENT &amp; VISIT DETAILS</span>
              <span style={{ fontSize: '11px', fontWeight: 900, color: '#0f52ba' }}>{tokenAgeSex(tokenPrintData)}</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px', fontWeight: 700, color: '#1e293b' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: '6px' }}>
                <span style={{ color: '#64748b' }}>Patient Name</span>
                <span style={{ fontWeight: 900, color: '#0f172a' }}>{patientName}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: '6px' }}>
                <span style={{ color: '#64748b' }}>Patient ID / MRN</span>
                <span style={{ fontWeight: 900, color: '#0f52ba' }}>{patientId}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #f1f5f9', paddingBottom: '6px' }}>
                <span style={{ color: '#64748b' }}>Scheduled Date</span>
                <span style={{ fontWeight: 800 }}>{new Date(tokenPrintData.dateTime || Date.now()).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}</span>
              </div>
              {tokenReferredBy(tokenPrintData) && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#64748b' }}>Referred By</span>
                  <span style={{ fontWeight: 900, color: '#16a34a' }}>{tokenReferredBy(tokenPrintData)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Card 4: Services Availed Ledger */}
          <div className="android-card">
            <div className="android-card-header">
              <span className="android-card-title">🩺 SERVICES AVAILED ({lines.length})</span>
              {totalAmount > 0 && <span style={{ fontSize: '12px', fontWeight: 900, color: '#0f52ba' }}>₹{totalAmount.toLocaleString()}</span>}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {lines.map((line, idx) => (
                <div key={line.id || idx} style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '12px', background: '#f8fafc', border: '1px solid #e2e8f0' }}>
                  <span style={{ padding: '3px 8px', borderRadius: '6px', background: '#eff6ff', color: '#0f52ba', fontSize: '10px', fontWeight: 950 }}>
                    {line.modality || 'OT'}
                  </span>
                  <span style={{ flex: 1, fontSize: '12.5px', fontWeight: 800, color: '#1e293b' }}>
                    {line.serviceName || '—'}
                  </span>
                  {Number(line.amount) > 0 && (
                    <span style={{ fontSize: '12px', fontWeight: 950, color: '#0f172a' }}>
                      ₹{Number(line.amount).toLocaleString()}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Card 5: Low-Bandwidth Live QR Tracker */}
          <div className="android-card" style={{ textAlign: 'center', padding: '20px', background: '#f8fafc', border: '1.5px dashed #cbd5e1' }}>
            <div style={{ fontSize: '11px', fontWeight: 950, color: '#0f52ba', letterSpacing: '1px', marginBottom: '4px' }}>
              ⚡ LOW-BANDWIDTH LIVE TRACKER
            </div>
            <div style={{ fontSize: '11px', color: '#64748b', marginBottom: '16px', lineHeight: 1.4 }}>
              Patient or staff can scan this locally-generated QR code to track diagnostic report status in real time.
            </div>
            <div style={{ display: 'inline-flex', padding: '12px', background: 'white', borderRadius: '16px', boxShadow: '0 8px 25px rgba(0,0,0,0.08)', border: '1px solid #e2e8f0' }}>
              <QRCodeCanvas value={shareUrl || ''} size={160} level="M" includeMargin={false} />
            </div>
            <div style={{ marginTop: '12px', fontSize: '10px', fontWeight: 800, color: '#94a3b8' }}>
              POWERED BY NEXEAGLE • OFFLINE FIRST PWA
            </div>
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="android-booking-bottombar">
          <button
            type="button"
            className="android-btn-secondary"
            onClick={() => setTokenPrintData(null)}
          >✕ CLOSE</button>
          <button
            type="button"
            className="android-btn-primary success"
            onClick={handleWhatsAppShare}
          >
            💬 SEND VIA WHATSAPP (1-TAP)
          </button>
        </div>

        <style>{`@media print { body * { visibility: hidden !important; } .android-booking-activity, .android-booking-activity * { visibility: visible !important; } .android-booking-activity { position: absolute; left: 0; top: 0; width: 100%; background: white !important; } .android-booking-topbar, .android-booking-bottombar, button { display: none !important; } }`}</style>
      </div>
    );
  };

  // ============================================================
  //  NATIVE ANDROID MOBILE ARRIVAL CELEBRATION SHEET
  // ============================================================
  const renderMobileAndroidArrivedModal = () => {
    if (!arrivedModal.open) return null;

    const tokenVal = arrivedModal.tokenNo != null ? formatToken(arrivedModal.tokenNo) : null;
    const patientName = (arrivedModal.patientName || 'Patient').toUpperCase();
    const clinicName = activeCenter?.name || activeCenter?.hospitalName || '1RAD DIAGNOSTICS';
    const appObj = arrivedModal.app || appointments.find(a => (a.id || a.appointmentId) === arrivedModal.appointmentId) || {
      patientName: arrivedModal.patientName,
      tokenNo: arrivedModal.tokenNo,
      mobile: arrivedModal.mobile,
      dateTime: new Date().toISOString(),
      services: arrivedModal.services
    };
    const shareUrl = typeof window !== 'undefined' ? `${window.location.origin}/track/${appObj.appointmentId || appObj.id || ''}` : '';

    const handleWhatsAppShare = () => {
      const msg = `🎉 *${clinicName}*\n\nHello *${patientName}*, you have checked in successfully!\n\n🎟️ *YOUR QUEUE TOKEN NO: ${tokenVal || 'ASSIGNED'}*\n\nPlease wait in our comfortable seating lounge. Track your turn and reports live here:\n${shareUrl}\n\nThank you!`;
      const phone = (arrivedModal.mobile || appObj.mobile || '').replace(/\D/g, '');
      if (phone && phone.length >= 10) {
        window.open(`https://wa.me/91${phone.slice(-10)}?text=${encodeURIComponent(msg)}`, '_blank');
      } else {
        window.open(`https://api.whatsapp.com/send?text=${encodeURIComponent(msg)}`, '_blank');
      }
    };

    const handleOpenPass = () => {
      setArrivedModal({ open: false, tokenNo: null, patientName: '', mobile: '', app: null, services: [] });
      setTokenPrintData(appObj);
    };

    return (
      <div onClick={() => setArrivedModal({ open: false, tokenNo: null, patientName: '', mobile: '', app: null, services: [] })}
        style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,30,0.75)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 100005, padding: '0', animation: 'fadeIn 0.2s ease-out' }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '500px', background: '#ffffff', borderRadius: '28px 28px 0 0', overflow: 'hidden', boxShadow: '0 -20px 60px rgba(0,0,0,0.5)', paddingBottom: 'safe-area-inset-bottom' }}>
          {/* Top Grab Bar / Header */}
          <div style={{ padding: '24px 20px 20px', background: 'linear-gradient(135deg, #059669 0%, #047857 100%)', color: 'white', textAlign: 'center', position: 'relative' }}>
            <div style={{ width: '40px', height: '4px', borderRadius: '999px', background: 'rgba(255,255,255,0.4)', margin: '0 auto 16px' }} />
            <div style={{ fontSize: '38px', lineHeight: 1 }}>🎉</div>
            <div style={{ fontSize: '18px', fontWeight: 950, marginTop: '8px', letterSpacing: '-0.3px' }}>PATIENT ARRIVED &amp; QUEUED!</div>
            <div style={{ fontSize: '13px', fontWeight: 700, opacity: 0.9, marginTop: '4px' }}>{patientName}</div>
          </div>

          {/* Body Content */}
          <div style={{ padding: '24px 20px' }}>
            {tokenVal ? (
              <div style={{ textAlign: 'center', marginBottom: '20px', padding: '16px', background: '#f8fafc', borderRadius: '20px', border: '2px solid #e2e8f0' }}>
                <div style={{ fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '1.5px' }}>ASSIGNED QUEUE TOKEN</div>
                <div style={{ fontSize: '60px', fontWeight: 950, color: '#0f52ba', lineHeight: 1.05, fontVariantNumeric: 'tabular-nums', margin: '6px 0' }}>
                  {tokenVal}
                </div>
                <div style={{ fontSize: '11px', fontWeight: 800, color: '#16a34a' }}>🟢 Active in Queue • Ready for Technicians</div>
              </div>
            ) : (
              <div style={{ textAlign: 'center', marginBottom: '20px', padding: '16px', background: '#f8fafc', borderRadius: '20px', border: '1px dashed #cbd5e1', color: '#64748b', fontSize: '13px', fontWeight: 700 }}>
                Token will appear once assigned by server.
              </div>
            )}

            {arrivedModal.services && arrivedModal.services.length > 0 && (
              <div style={{ marginBottom: '20px' }}>
                <div style={{ fontSize: '10px', fontWeight: 950, color: '#94a3b8', letterSpacing: '1px', marginBottom: '8px' }}>
                  SCHEDULED SERVICES ({arrivedModal.services.length})
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                  {arrivedModal.services.map((s, i) => (
                    <span key={i} style={{ padding: '6px 12px', borderRadius: '10px', background: '#f1f5f9', border: '1px solid #e2e8f0', fontSize: '12px', fontWeight: 800, color: '#1e293b', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span style={{ fontSize: '9px', fontWeight: 950, color: '#0e7490', background: '#ecfeff', padding: '2px 6px', borderRadius: '4px' }}>{(s.modality || 'OT').toUpperCase()}</span>
                      {s.serviceName}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 1-Tap Action Grid */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                type="button"
                onClick={handleWhatsAppShare}
                style={{ width: '100%', padding: '15px', borderRadius: '16px', border: 'none', background: '#16a34a', color: 'white', fontWeight: 900, fontSize: '14px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px', boxShadow: '0 8px 20px rgba(22,163,74,0.3)' }}
              >
                <span style={{ fontSize: '20px' }}>💬</span> WhatsApp Token &amp; Tracking Link
              </button>

              <button
                type="button"
                onClick={handleOpenPass}
                style={{ width: '100%', padding: '15px', borderRadius: '16px', border: '1.5px solid #0f52ba', background: '#eff6ff', color: '#0f52ba', fontWeight: 900, fontSize: '14px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}
              >
                <span style={{ fontSize: '20px' }}>🎟️</span> View / Print Digital Queue Pass
              </button>

              <button
                type="button"
                onClick={() => setArrivedModal({ open: false, tokenNo: null, patientName: '', mobile: '', app: null, services: [] })}
                style={{ width: '100%', padding: '14px', borderRadius: '16px', border: 'none', background: '#f1f5f9', color: '#475569', fontWeight: 900, fontSize: '14px', cursor: 'pointer', marginTop: '4px' }}
              >
                ✔️ Done • Next Patient
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  };

  // ============================================================
  //  PRINT MODAL
  // ============================================================
  const renderTokenModal = () => {
    if (!tokenPrintData) return null;
    if (isMobile) return renderMobileAndroidTokenModal();
    return (
      <div className="modal-overlay" style={{ background: 'rgba(0,0,0,0.85)', zIndex: 10000, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'fixed', inset: 0 }}>
        <div style={{ width: '400px', background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.5)' }}>
          <div style={{ padding: '20px', background: '#0a1628', color: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '12px', fontWeight: 900, letterSpacing: '1px' }}>THERMAL PREVIEW (80mm)</span>
            <button onClick={() => setTokenPrintData(null)} style={{ background: 'none', border: 'none', color: 'white', fontSize: '18px', cursor: 'pointer' }}>✕</button>
          </div>
          <div style={{ padding: '20px', display: 'flex', justifyContent: 'center', background: '#f1f5f9' }}>
            <div id="thermal-token" style={{ width: '80mm', background: 'white', padding: '6mm 5mm', boxShadow: '0 5px 15px rgba(0,0,0,0.1)', color: 'black', fontFamily: "'Courier New', Courier, monospace", textAlign: 'center', lineHeight: '1.2' }}>
              <div style={{ borderBottom: '2px solid #000', paddingBottom: '6px', marginBottom: '8px' }}>
                <div style={{ fontSize: '16px', fontWeight: 900, textTransform: 'uppercase' }}>{activeCenter?.name || '1RAD HUB'}</div>
                <div style={{ fontSize: '8px', fontWeight: 700, marginTop: '2px' }}>DIAGNOSTIC COMMAND CENTER</div>
              </div>
              <div style={{ marginBottom: '10px' }}>
                {isPatientArrived(tokenPrintData) ? (
                  <>
                    <div style={{ fontSize: '9px', fontWeight: 800 }}>TOKEN NO.</div>
                    <div style={{ fontSize: '38px', fontWeight: 950, margin: '2px 0' }}>{(tokenPrintData.tokenNo ?? tokenPrintData.dailyTokenNumber) != null ? formatToken(tokenPrintData.tokenNo ?? tokenPrintData.dailyTokenNumber) : tokenPrintData.id}</div>
                  </>
                ) : (
                  // Not arrived yet — no queue token exists, so withhold the number.
                  <div style={{ fontSize: '13px', fontWeight: 800, margin: '6px 0', padding: '8px 6px', border: '1px dashed #000' }}>TOKEN ISSUED ON ARRIVAL</div>
                )}
              </div>
              <div style={{ borderTop: '1px dashed #000', borderBottom: '1px dashed #000', padding: '8px 0', margin: '8px 0', textAlign: 'left' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '4px' }}>
                  <span style={{ fontSize: '8px', fontWeight: 700 }}>PATIENT ID:</span>
                  <span style={{ fontSize: '10px', fontWeight: 900 }}>{tokenPrintData.patientIdentifier || tokenPrintData.ptid || tokenPrintData.patientId}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ fontSize: '8px', fontWeight: 700 }}>NAME:</span>
                  <span style={{ fontSize: '11px', fontWeight: 950 }}>{tokenPrintData.patientName.toUpperCase()}</span>
                </div>
                {tokenAgeSex(tokenPrintData) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px' }}>
                    <span style={{ fontSize: '8px', fontWeight: 700 }}>AGE / SEX:</span>
                    <span style={{ fontSize: '10px', fontWeight: 900 }}>{tokenAgeSex(tokenPrintData)}</span>
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: '8px', fontWeight: 700 }}>DATE:</span>
                  <span style={{ fontSize: '10px', fontWeight: 900 }}>{new Date(tokenPrintData.dateTime).toLocaleDateString('en-GB', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' })} - {new Date(tokenPrintData.dateTime).toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })} IST</span>
                </div>
                {tokenReferredBy(tokenPrintData) && (
                  <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '6px' }}>
                    <span style={{ fontSize: '8px', fontWeight: 700 }}>REFERRED BY:</span>
                    <span style={{ fontSize: '10px', fontWeight: 900, textAlign: 'right' }}>{tokenReferredBy(tokenPrintData)}</span>
                  </div>
                )}
              </div>
              {(() => {
                // Multi-service token. Lists every service availed on
                // the visit with its price + a total at the bottom so
                // the patient walks out with an itemised slip. Falls
                // back to the legacy single-line render (MODALITY: ...
                // + service name) only when there's exactly one line —
                // keeps the slip clean for the common single-modality
                // walk-in.
                const _tokenLines = getServiceLines(tokenPrintData);
                if (_tokenLines.length <= 1) {
                  const _solo = _tokenLines[0] || {};
                  return (
                    <div style={{ marginTop: '8px', textAlign: 'left' }}>
                      <div style={{ fontSize: '9px', fontWeight: 800, color: '#333' }}>
                        MODALITY: {_solo.modality || tokenPrintData.modality || '-'}
                      </div>
                      <div style={{ fontSize: '12px', fontWeight: 950, marginTop: '2px', borderLeft: '3px solid black', paddingLeft: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                        <span style={{ flex: 1, minWidth: 0, wordBreak: 'break-word' }}>
                          {_solo.serviceName || tokenPrintData.service || '-'}
                        </span>
                        {Number(_solo.amount || tokenPrintData.amount) > 0 && (
                          <span style={{ fontSize: '11px', fontWeight: 950, whiteSpace: 'nowrap' }}>
                            ₹{Number(_solo.amount || tokenPrintData.amount).toLocaleString()}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                }

                const _tokenTotal = _tokenLines.reduce((acc, l) => acc + (Number(l.amount) || 0), 0);
                return (
                  <div style={{ marginTop: '8px', textAlign: 'left' }}>
                    <div style={{
                      fontSize: '9px', fontWeight: 900, color: '#000',
                      letterSpacing: '0.6px',
                      borderBottom: '1px solid #000', paddingBottom: '3px', marginBottom: '5px',
                    }}>
                      SERVICES AVAILED ({_tokenLines.length})
                    </div>
                    {_tokenLines.map((line, idx) => (
                      <div key={line.id || `tok-${idx}`} style={{
                        display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start',
                        gap: '6px', marginBottom: idx === _tokenLines.length - 1 ? '0' : '4px',
                      }}>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: '10px', fontWeight: 950, lineHeight: 1.15, wordBreak: 'break-word' }}>
                            {line.serviceName || '-'}
                          </div>
                          <div style={{ fontSize: '8px', fontWeight: 700, color: '#333', marginTop: '1px' }}>
                            {line.modality || ''}
                          </div>
                        </div>
                        <span style={{ fontSize: '10px', fontWeight: 950, whiteSpace: 'nowrap' }}>
                          ₹{Number(line.amount || 0).toLocaleString()}
                        </span>
                      </div>
                    ))}
                    <div style={{
                      borderTop: '1.5px solid #000',
                      marginTop: '6px', paddingTop: '4px',
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    }}>
                      <span style={{ fontSize: '10px', fontWeight: 950, letterSpacing: '0.5px' }}>
                        TOTAL
                      </span>
                      <span style={{ fontSize: '12px', fontWeight: 950 }}>
                        ₹{_tokenTotal.toLocaleString()}
                      </span>
                    </div>
                  </div>
                );
              })()}

              <div style={{ marginTop: '12px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '8px', background: '#f8fafc', borderRadius: '12px', border: '1px solid #e2e8f0', width: '65mm' }}>
                  {/* QR generated LOCALLY (qrcode.react) — the tokenized tracking
                      URL must never be sent to a third-party QR service, where it
                      would leak the capability token + PHI URL into their logs.
                      level="M" (15% correction) keeps 18mm of paper scannable. */}
                  <div style={{ width: '18mm', height: '18mm', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <QRCodeCanvas value={tokenPrintQrUrl || ''} size={180} level="M" includeMargin={false} style={{ width: '18mm', height: '18mm' }} />
                  </div>
                  <div style={{ textAlign: 'left' }}>
                    <div style={{ fontSize: '9px', fontWeight: 950, color: '#0f52ba' }}>LIVE STATUS</div>
                    <div style={{ fontSize: '7px', fontWeight: 700, color: '#64748b' }}>SCAN TO TRACK YOUR JOURNEY</div>
                  </div>
                </div>
              </div>

              <div style={{ marginTop: '10px', fontSize: '8px', fontWeight: 700, color: '#94a3b8' }}>PRINTED: {new Date().toLocaleTimeString('en-US', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true })} IST</div>
              {/* Clean brand line — matches the scanned live-tracker footer. */}
              <div style={{ marginTop: '8px', paddingTop: '6px', borderTop: '1px dashed #000', fontSize: '8px', fontWeight: 800, letterSpacing: '0.5px', color: '#000' }}>POWERED BY NEXEAGLE</div>
            </div>
          </div>
          <div style={{ padding: '20px', display: 'flex', gap: '10px' }}>
            <button className="gamified-btn" style={{ flex: 1, padding: '14px' }} onClick={() => window.print()}>CONFIRM PRINT</button>
            <button style={{ flex: 1, background: '#f1f5f9', border: '1px solid #dee2e6', borderRadius: '12px', fontSize: '12px', fontWeight: 800, cursor: 'pointer' }} onClick={() => setTokenPrintData(null)}>DISCARD</button>
          </div>
        </div>
        <style>{`@media print { body * { visibility: hidden !important; } #thermal-token, #thermal-token * { visibility: visible !important; } #thermal-token { position: absolute; left: 0; top: 0; width: 80mm; box-shadow: none !important; margin: 0; padding: 3mm 0; } }`}</style>
      </div>
    );
  };

  // ============================================================
  //  MAIN RENDER
  // ============================================================
  return (
    <div className="appointment-board-container">
      {!deskOld ? (
        <FrontDesk
          rows={filteredAppointments}
          loading={loading || listLoading}
          today={TODAY}
          tab={activeTab}
          onTab={setActiveTab}
          filters={filters}
          onFilters={setFilters}
          search={searchQuery}
          onSearch={setSearchQuery}
          archive={{ mode: archiveFilterMode, onMode: setArchiveFilterMode, range: pastDateRange, onRange: setPastDateRange }}
          modalities={offeredModalities}
          doctors={doctors}
          requestsCount={doctorRequestsPendingCount}
          onRequests={() => setDoctorRequestsOpen(true)}
          onNew={() => openNewVisit()}
          isOverdue={isOverdue}
          paidIds={paidApptIds}
          billsFrom={paidWindowStart}
          onArrive={(app) => handleAction(app.appointmentId, 'CONFIRM')}
          onGive={(app) => handleAction(app.appointmentId, 'DELIVER')}
          onGiveLine={(app, line) => handleDeliverService(app, line)}
          onEdit={(app) => startEditingAppointment(app)}
          onToken={(app) => handlePrintToken(app)}
          onDetails={(app) => setViewAppointment(app)}
          onChangeSender={(app) => openChangeRef(app)}
          onCancel={(app) => setCancelConfirmModal({ isOpen: true, appointmentId: app.appointmentId || app.id, patientName: app.patientName })}
          onReport={(app, lineId) => handlePreviewPrint(app, lineId)}
          onMoneyChanged={() => { fetchPaidApptIds(); refreshAppointments(); }}
          oldListHref={`${window.location.pathname}?desk=old`}
        />
      ) : (<>
      {isMobile ? (
        /* ==========================================================================
           PREMIUM MOBILE ANDROID APP VIEW (ONLY FOR PHONES < 768px)
           ========================================================================== */
        <div className="mobile-android-appt-header">
          {/* 1. Android Sticky App Bar */}
          <div className="mobile-app-bar">
            <div className="mobile-app-bar-top">
              <div className="mobile-app-title">
                {tr('page.appointments')}
              </div>
              <button 
                type="button"
                onClick={handleMobileSync}
                disabled={mobileSyncing}
                className={`mobile-sync-pill ${!isOnline || (counts?.pending > 0) ? 'offline' : 'online'}`}
              >
                <span className={mobileSyncing ? 'spin-icon' : ''}>
                  {!isOnline ? '📴' : ((counts?.pending > 0) ? '🔄' : '🟢')}
                </span>
                <span>
                  {!isOnline ? 'Offline' : ((counts?.pending > 0) ? `${counts.pending} Outbox` : (mobileSyncing ? 'Syncing…' : tr('hdr.online')))}
                </span>
              </button>
            </div>
            
            <div className="mobile-app-bar-bottom">
              <div className="mobile-tab-pills">
                <button 
                  className={`mobile-tab-pill ${activeTab === 'TODAY' ? 'active' : ''}`}
                  onClick={() => setActiveTab('TODAY')}
                >
                  {tr('filter.today')} <span className="tab-badge">{stats.total || 0}</span>
                </button>
                <button 
                  className={`mobile-tab-pill ${activeTab === 'PAST' ? 'active' : ''}`}
                  onClick={() => setActiveTab('PAST')}
                >
                  {tr('filter.past')}
                </button>
                <button 
                  className={`mobile-tab-pill ${activeTab === 'FUTURE' ? 'active' : ''}`}
                  onClick={() => setActiveTab('FUTURE')}
                >
                  {tr('filter.future')}
                </button>
              </div>
              {doctorRequestsPendingCount > 0 && (
                <button className="mobile-fab-btn" style={{ background: '#0f52ba' }} onClick={() => setDoctorRequestsOpen(true)}>
                  📋 {doctorRequestsPendingCount}
                </button>
              )}
              <button
                className="mobile-fab-btn"
                onClick={() => openNewVisit()}
              >
                <span>+</span> {tr('act.new')}
              </button>
            </div>
          </div>

          {/* 2. Horizontal Thumb-Scroll Stats Carousel */}
          <div className="mobile-stats-carousel">
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #0f52ba' }}>
              <span className="stat-label">{tr('stage.total')}</span>
              <div className="stat-value">{stats.total || 0}</div>
            </div>
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #64748b' }}>
              <span className="stat-label">{activeTab === 'PAST' ? tr('stage.noShow') : tr('stage.notArrived')}</span>
              <div className="stat-value" style={{ color: activeTab === 'PAST' ? '#dc2626' : '#475569' }}>
                {activeTab === 'PAST' ? (stats.noShow || 0) : (stats.expected || 0)}
              </div>
            </div>
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #059669' }}>
              <span className="stat-label">{tr('stage.arrived')}</span>
              <div className="stat-value" style={{ color: '#059669' }}>{stats.arrived || 0}</div>
            </div>
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #d97706' }}>
              <span className="stat-label">{tr('stage.inScan')}</span>
              <div className="stat-value" style={{ color: '#5B21B6' }}>{stats.scanning || 0}</div>
            </div>
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #7c3aed' }}>
              <span className="stat-label">{tr('stage.waitingReport')}</span>
              <div className="stat-value" style={{ color: '#9A3412' }}>{(stats.scanned || 0) + (stats.reporting || 0)}</div>
              <span className="stat-sub">{stats.finalized || 0} {tr('stage.reportReady')}</span>
            </div>
            <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #0284c7' }}>
              <span className="stat-label">{tr('stage.given')}</span>
              <div className="stat-value" style={{ color: '#334155' }}>{stats.delivered || 0}</div>
            </div>
            {activeTab !== 'FUTURE' && (
              <div className="mobile-stat-tile" style={{ borderLeft: '4px solid #e11d48' }}>
                <span className="stat-label">{tr('stage.cancelled')}</span>
                <div className="stat-value" style={{ color: '#be123c' }}>{stats.cancelled || 0}</div>
              </div>
            )}
          </div>

          {/* 3. Touch-Friendly Filter Console (Android App Style) */}
          <div className="mobile-filter-strip">
            {/* Top Row: Search & "Not Arrived" Tactile Toggle + Reset */}
            <div className="mobile-search-toggle-row">
              <div className="mobile-search-box">
                <span className="mobile-search-icon">🔍</span>
                <input
                  type="text"
                  placeholder={tr('act.search')}
                  value={searchQuery}
                  onChange={e => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="clear-search-btn" onClick={() => setSearchQuery('')}>✕</button>
                )}
              </div>

              {(() => {
                const waiting = (stats.expected || 0) > 0;
                const on = filters.notArrived;
                return (
                  <button
                    type="button"
                    onClick={() => setFilters({ ...filters, notArrived: !filters.notArrived })}
                    className={`mobile-not-arrived-toggle ${on ? 'active-amber' : (waiting ? 'pulse-amber' : '')}`}
                    title="Toggle Not Arrived Patients"
                  >
                    <span className="toggle-icon">🕒</span>
                    <span className="toggle-text">{tr('filter.notArrived')}</span>
                    <span className="toggle-badge">{stats.expected || 0}</span>
                  </button>
                );
              })()}

              {(searchQuery || filters.modality !== 'ALL' || filters.doctor !== 'ALL' || filters.notArrived) && (
                <button 
                  type="button" 
                  className="mobile-reset-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setFilters({ date: TODAY, status: 'ALL', modality: 'ALL', doctor: 'ALL', notArrived: false });
                  }}
                  title="Reset All Filters"
                >
                  ✕ Reset
                </button>
              )}
            </div>

            {/* UI review: on a phone the patients come first — test type and doctor
                filters open from this button instead of always taking half the screen. */}
            <button
              type="button"
              onClick={() => setShowMobileFilters(v => !v)}
              aria-expanded={showMobileFilters}
              style={{ alignSelf: 'flex-start', height: '44px', padding: '0 16px', borderRadius: '999px', border: '1.5px solid #CBD5E1', background: (filters.modality !== 'ALL' || filters.doctor !== 'ALL') ? '#EEF2FF' : 'white', color: '#1E293B', fontSize: '15px', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '8px' }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" /></svg>
              {showMobileFilters ? tr('filter.hide') : tr('filter.show')}
              {(filters.modality !== 'ALL' || filters.doctor !== 'ALL') && <span style={{ width: 8, height: 8, borderRadius: 999, background: '#3730A3' }} />}
            </button>

            {showMobileFilters && (<>
            {/* Middle Row: Modality Quick-Tap Pills */}
            <div className="mobile-modality-bar">
              <span className="modality-bar-label">{tr('filter.testType')}</span>
              <div className="modality-pills-scroll">
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, modality: 'ALL' })}
                  className={`mod-quick-pill ${filters.modality === 'ALL' ? 'active' : ''}`}
                >
                  All
                </button>
                {offeredModalities.map(m => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setFilters({ ...filters, modality: m })}
                    className={`mod-quick-pill ${filters.modality === m ? 'active' : ''}`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            {/* Bottom Row: Specialist Quick-Tap Pills (No Dropdown!) */}
            <div className="mobile-modality-bar" style={{ borderTop: 'none', paddingTop: 0 }}>
              <span className="modality-bar-label">SPECIALIST:</span>
              <div className="modality-pills-scroll">
                <button
                  type="button"
                  onClick={() => setFilters({ ...filters, doctor: 'ALL' })}
                  className={`mod-quick-pill ${filters.doctor === 'ALL' ? 'active-doctor' : ''}`}
                >
                  All Specialists
                </button>
                {doctors.map(d => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setFilters({ ...filters, doctor: d })}
                    className={`mod-quick-pill ${filters.doctor === d ? 'active-doctor' : ''}`}
                  >
                    🩺 {d}
                  </button>
                ))}
              </div>
            </div>

            </>)}

            {/* Archive Filter Row (Only for PAST tab) */}
            {activeTab === 'PAST' && (
              <div className="mobile-modality-bar" style={{ borderTop: 'none', paddingTop: 0 }}>
                <span className="modality-bar-label">ARCHIVE:</span>
                <div className="modality-pills-scroll">
                  <button
                    type="button"
                    onClick={() => setArchiveFilterMode('ALL')}
                    className={`mod-quick-pill ${archiveFilterMode === 'ALL' ? 'active' : ''}`}
                  >
                    All Past Data
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchiveFilterMode('YESTERDAY')}
                    className={`mod-quick-pill ${archiveFilterMode === 'YESTERDAY' ? 'active' : ''}`}
                  >
                    Yesterday
                  </button>
                  <button
                    type="button"
                    onClick={() => setArchiveFilterMode('RANGE')}
                    className={`mod-quick-pill ${archiveFilterMode === 'RANGE' ? 'active' : ''}`}
                  >
                    Custom Date Range
                  </button>
                </div>
              </div>
            )}

            {activeTab === 'PAST' && archiveFilterMode === 'RANGE' && (
              <div className="mobile-date-range-box">
                <input 
                  type="date" 
                  value={pastDateRange.start}
                  max={TODAY}
                  onChange={e => setPastDateRange(prev => ({ ...prev, start: e.target.value }))}
                />
                <span>to</span>
                <input 
                  type="date" 
                  value={pastDateRange.end}
                  max={TODAY}
                  onChange={e => setPastDateRange(prev => ({ ...prev, end: e.target.value }))}
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        /* ==========================================================================
           DESKTOP & IPAD VIEW (PRESERVED 100% UNTOUCHED)
           ========================================================================== */
        <>
          {/* --- PAGE HEADER --- */}
          <div className="appt-page-top">
        <div className="appt-page-header">
          <div className="appt-page-title-block">
            <h1 className="appt-page-title">{tr('page.appointments')}</h1>
          </div>

          <div className="appt-page-actions">
            <div className="appt-tab-toggle">
              <button 
                className={`appt-tab-btn ${activeTab === 'TODAY' ? 'active' : ''}`}
                onClick={() => setActiveTab('TODAY')}
              >
                {tr('filter.today')}
              </button>
              <button 
                className={`appt-tab-btn ${activeTab === 'PAST' ? 'active' : ''}`}
                onClick={() => setActiveTab('PAST')}
              >
                {tr('filter.past')}
              </button>
              <button 
                className={`appt-tab-btn ${activeTab === 'FUTURE' ? 'active' : ''}`}
                onClick={() => setActiveTab('FUTURE')}
              >
                {tr('filter.future')}
              </button>
            </div>
            
            {doctorRequestsPendingCount > 0 && (
              <button className="appt-new-mission-btn" style={{ background: '#0f172a' }} onClick={() => setDoctorRequestsOpen(true)}>
                📋 Doctor requests · {doctorRequestsPendingCount} pending
              </button>
            )}
            <button className="appt-new-mission-btn" onClick={() => openNewVisit()}>
              + {tr('act.new')}
            </button>
          </div>
        </div>
      </div>

      {/* --- INTEL CARDS --- */}
      <div className="intel-cards-grid" style={{
        display: 'grid',
        gridTemplateColumns: isMobile ? '1fr 1fr' : (activeTab === 'FUTURE' ? 'repeat(6, 1fr)' : 'repeat(7, 1fr)'),
        gap: '16px',
        marginBottom: '24px'
      }}>
        {/* Card 1: Total Volume */}
        <div className="intel-card dark" style={{
          background: 'linear-gradient(135deg, #1e293b 0%, #0f172a 100%)',
          color: 'white',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
          border: '1px solid rgba(255, 255, 255, 0.05)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#94a3b8', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.total')}</span>
          <div className="intel-value" style={{ fontSize: '28px', fontWeight: 950, margin: '6px 0', fontFamily: 'monospace' }}>{stats.total}</div>
        </div>

        {/* Card 2: Expected */}
        <div className="intel-card" style={{
          background: '#ffffff',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05), 0 2px 4px -1px rgba(0, 0, 0, 0.03)',
          border: '1px solid #e2e8f0',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#64748b', letterSpacing: '1px', textTransform: 'uppercase' }}>{activeTab === 'PAST' ? tr('stage.noShow') : tr('stage.notArrived')}</span>
          <div className="intel-value" style={{ fontSize: '28px', fontWeight: 950, margin: '6px 0', color: activeTab === 'PAST' ? '#dc2626' : '#475569', fontFamily: 'monospace' }}>{activeTab === 'PAST' ? stats.noShow : stats.expected}</div>
        </div>

        {/* Card 3: Arrived */}
        <div className="intel-card" style={{
          background: '#ecfdf5',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
          border: '1px solid #d1fae5',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#047857', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.arrived')}</span>
          <div className="intel-value" style={{ fontSize: '28px', fontWeight: 950, margin: '6px 0', color: '#059669', fontFamily: 'monospace' }}>{stats.arrived}</div>
        </div>

        {/* Card 4: Clinical */}
        <div className="intel-card" style={{
          background: '#fffbeb',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
          border: '1px solid #fef3c7',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#b45309', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.inScan')}</span>
          <div className="intel-value" style={{ fontSize: '22px', fontWeight: 950, margin: '10px 0', color: '#d97706', fontFamily: 'monospace' }}>
            {stats.scanning || 0}
          </div>
        </div>

        {/* Card 5: Backlog */}
        <div className="intel-card" style={{
          background: '#f5f3ff',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
          border: '1px solid #ddd6fe',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#6d28d9', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.waitingReport')}</span>
          <div className="intel-value" style={{ fontSize: '22px', fontWeight: 950, margin: '10px 0', color: '#7c3aed', fontFamily: 'monospace' }}>
            {(stats.scanned || 0) + (stats.reporting || 0)}
          </div>
          <div className="intel-trend" style={{ fontSize: '13px', color: '#166534', fontWeight: 700 }}>
            {stats.finalized || 0} {tr('stage.reportReady')}
          </div>
        </div>

        {/* Card 6: Delivered */}
        <div className="intel-card" style={{
          background: '#f0f9ff',
          padding: '20px',
          borderRadius: '20px',
          boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
          border: '1px solid #e0f2fe',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          minHeight: '100px'
        }}>
          <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#0369a1', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.given')}</span>
          <div className="intel-value" style={{ fontSize: '28px', fontWeight: 950, margin: '6px 0', color: '#0284c7', fontFamily: 'monospace' }}>{stats.delivered}</div>
        </div>

        {/* Card 7: Cancelled — Today & Past only */}
        {activeTab !== 'FUTURE' && (
          <div className="intel-card" style={{
            background: '#fff1f2',
            padding: '20px',
            borderRadius: '20px',
            boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.05)',
            border: '1px solid #fecdd3',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'space-between',
            minHeight: '100px'
          }}>
            <span className="intel-label" style={{ fontSize: '9px', fontWeight: 900, color: '#be123c', letterSpacing: '1px', textTransform: 'uppercase' }}>{tr('stage.cancelled')}</span>
            <div className="intel-value" style={{ fontSize: '28px', fontWeight: 950, margin: '6px 0', color: '#e11d48', fontFamily: 'monospace' }}>{stats.cancelled}</div>
          </div>
        )}
      </div>

      {/* --- FILTER BAR --- */}
      <div className="filter-bar-responsive">
        <div className="filter-search-group">
          <input
            type="text"
            placeholder={tr('ab.search')}
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
          />
        </div>

        <div className="filter-select-group">
          {activeTab === 'PAST' && (
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
              <select 
                className="filter-select"
                value={archiveFilterMode}
                onChange={e => {
                  setArchiveFilterMode(e.target.value);
                }}
              >
                <option value="ALL">All Past Data</option>
                <option value="YESTERDAY">Yesterday</option>
                <option value="RANGE">Custom Date Range</option>
              </select>
              
              {archiveFilterMode === 'RANGE' && (
                <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                  <input 
                    type="date" 
                    value={pastDateRange.start}
                    max={TODAY}
                    onChange={e => setPastDateRange(prev => ({ ...prev, start: e.target.value }))}
                    className="filter-select"
                    style={{ width: 'auto', padding: '0 8px' }}
                  />
                  <span style={{color: '#64748b', fontSize: '11px', fontWeight: 700}}>to</span>
                  <input 
                    type="date" 
                    value={pastDateRange.end}
                    max={TODAY}
                    onChange={e => setPastDateRange(prev => ({ ...prev, end: e.target.value }))}
                    className="filter-select"
                    style={{ width: 'auto', padding: '0 8px' }}
                  />
                </div>
              )}
            </div>
          )}

          <select
            className="filter-select"
            value={filters.modality}
            onChange={e => setFilters({...filters, modality: e.target.value})}
          >
            <option value="ALL">{tr('ab.allTests')}</option>
            {offeredModalities.map(m => <option key={m} value={m}>{m}</option>)}
          </select>

          <select
            className="filter-select"
            value={filters.doctor}
            onChange={e => setFilters({...filters, doctor: e.target.value})}
          >
            <option value="ALL">{tr('ab.allDoctors')}</option>
            {doctors.map(d => <option key={d} value={d}>{d}</option>)}
          </select>

          {/* One-click "Not Arrived" filter — high-visibility: amber attention
              style when patients are still waiting to be checked in, solid when
              the filter is on. Pulses gently while there are people waiting. */}
          {(() => {
            const waiting = (stats.expected || 0) > 0;
            const on = filters.notArrived;
            const bg = on ? '#f59e0b' : (waiting ? '#fffbeb' : 'white');
            const bd = on ? '#f59e0b' : (waiting ? '#f59e0b' : '#e2e8f0');
            const fg = on ? 'white' : (waiting ? '#b45309' : '#64748b');
            return (
              <button
                type="button"
                onClick={() => setFilters({ ...filters, notArrived: !filters.notArrived })}
                title="Show only patients who have not arrived yet"
                className={waiting && !on ? 'not-arrived-pulse' : ''}
                style={{
                  display: 'flex', alignItems: 'center', gap: '8px',
                  padding: '0 18px', height: '44px', borderRadius: '12px',
                  border: `2px solid ${bd}`, background: bg, color: fg,
                  fontSize: '13px', fontWeight: 900, cursor: 'pointer', whiteSpace: 'nowrap',
                  boxShadow: on
                    ? '0 6px 16px rgba(245,158,11,0.35)'
                    : (waiting ? '0 4px 12px rgba(245,158,11,0.20)' : 'none'),
                  letterSpacing: '0.2px', transition: 'all 0.15s',
                }}
              >
                <span style={{ fontSize: '16px' }}>🕒</span>
                {tr('stage.notArrived')}
                <span style={{
                  fontSize: '12px', fontWeight: 950, padding: '2px 9px', borderRadius: '999px',
                  background: on ? 'rgba(255,255,255,0.3)' : (waiting ? '#f59e0b' : '#eef2f6'),
                  color: on ? 'white' : (waiting ? 'white' : '#94a3b8'),
                  minWidth: '22px', textAlign: 'center',
                }}>{stats.expected}</span>
              </button>
            );
          })()}
        </div>

        <button className="filter-reset-btn" onClick={() => {
          setSearchQuery('');
          setFilters({ date: TODAY, status: 'ALL', modality: 'ALL', doctor: 'ALL', notArrived: false });
        }}>
          {tr('ab.reset')}
        </button>
      </div>
        </>
      )}

      <div style={{ marginBottom: '20px' }}>
        <div ref={listTopRef} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
          <span style={{ fontSize: '11px', fontWeight: 800, color: '#888', textTransform: 'uppercase', letterSpacing: '1px' }}>
            {tr(filteredAppointments.length === 1 ? 'ab.found.one' : 'ab.found', { n: filteredAppointments.length })}
            {totalPages > 1 && <span style={{ marginLeft: '10px', color: '#0f52ba' }}>— Page {currentPage} of {totalPages}</span>}
          </span>
          {!isMobile && (
            <div role="group" aria-label={tr('ab.view')} style={{ display: 'flex', gap: 6 }}>
              {[['compact', tr('ab.compact')], ['cards', tr('ab.cards')]].map(([v, label]) => (
                <button key={v} type="button" onClick={() => setListView(v)} aria-pressed={listView === v}
                  style={{ height: 34, padding: '0 14px', borderRadius: 999, fontSize: 13, fontWeight: 800, cursor: 'pointer',
                    border: listView === v ? 'none' : '1.5px solid #CBD5E1', background: listView === v ? '#111827' : 'white', color: listView === v ? 'white' : '#334155' }}>{label}</button>
              ))}
            </div>
          )}
        </div>

        {/* Appointments List - Responsive Display */}
        <div className="appointments-list-container" style={{ overflowX: 'auto', paddingBottom: '20px' }}>
          {(loading || listLoading) ? (
            <div className="empty-state">
              <div className="empty-state-title">LOADING RECORDS...</div>
            </div>
          ) : paginatedAppointments.length === 0 ? (
            <div className="empty-state">
              <div className="empty-state-title">NO APPOINTMENTS FOUND</div>
              <div className="empty-state-text">
                {searchQuery ? 'Try adjusting your search criteria' : 'No appointments scheduled'}
              </div>
            </div>
          ) : compactList ? (
            renderCompactList()
          ) : isMobile ? (
            /* Mobile/Tablet: Card Layout */
            <div className="appointments-cards">
              {paginatedAppointments.map(app => (
                <AppointmentCard
                  key={app.appointmentId}
                  appointment={app}
                  statusMeta={STATUS_META}
                  getNextAction={getNextAction}
                  onAction={handleAction}
                  onPrint={(app) => handlePrintToken(app)}
                  onPrescription={(app) => handlePreviewPrint(app)}
                  // Multi-service rollout — per-service Print prescription
                  // for the mobile/tablet expander, mirroring the desktop.
                  onPrintServicePrescription={(appointmentObj, serviceId) =>
                    handlePreviewPrint(appointmentObj, serviceId)
                  }
                  onEdit={(app) => startEditingAppointment(app)}
                  onCancel={(id) => {
                    const matchedApp = appointments.find(a => a.id === id || a.appointmentId === id);
                    setCancelConfirmModal({ isOpen: true, appointmentId: id, patientName: matchedApp?.patientName || 'this patient' });
                  }}
                  patients={patients}
                />
              ))}
            </div>
          ) : (
            /* Desktop: Table Layout */
            <div className="appointments-table">
              {/* Column header strip — gives the list a table-like
                  orientation now that each card is a flex layout
                  rather than a rigid grid. Subtle slate-on-white,
                  no border noise. The left band covers the identity
                  cluster (token + patient + meta line) and the
                  service ledger that sits inside the card; the right
                  band covers the action cluster (status + buttons). */}
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                padding: '0 16px 6px',
                marginBottom: '6px',
                borderBottom: '1px solid #e2e8f0',
                fontSize: '9px', fontWeight: 950, color: '#94a3b8',
                letterSpacing: '1.2px', textTransform: 'uppercase',
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '24px', flex: 1, minWidth: 0 }}>
                  <span style={{ flexShrink: 0 }}>Token · Patient</span>
                  <span style={{ flex: 1, minWidth: 0 }}>Services &amp; Billing</span>
                </div>
                <div style={{ flexShrink: 0 }}>Status · Actions</div>
              </div>

              {paginatedAppointments.map(app => (
                <div key={app.appointmentId}>
                  {renderAppointmentRow(app)}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Pagination */}
        {renderPagination()}
      </div>
      </>)}

      {renderDrawer()}
      <NewVisitSheet
        open={newVisit.open}
        request={newVisit.request}
        onClose={() => setNewVisit({ open: false, request: null })}
        onBooked={handleVisitBooked}
        onOldForm={() => { const req = newVisit.request; setNewVisit({ open: false, request: null }); if (req) openBookingFromRequest(req); else openOldBooking(); }}
        doctors={doctors}
        referrers={referrers}
        serviceRegistry={serviceRegistry}
        usage={statsAppointments}
        visits={appointments}
        isOnline={isOnline}
        today={TODAY}
        startDate={pinnedDate && pinnedDate >= TODAY ? pinnedDate : TODAY}
      />
      {renderEditDrawer()}
      {renderViewModal()}
      {renderTokenModal()}

      {/* Add New Referrer Modal */}
      {isAddingReferrer && (
        <div className="modal-overlay" style={{ background: 'rgba(0,0,0,0.7)', zIndex: 11000, display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'fixed', inset: 0 }}>
          <div style={{ width: '400px', background: 'white', borderRadius: '16px', overflow: 'hidden', boxShadow: '0 20px 60px rgba(0,0,0,0.3)' }}>
            <div style={{ padding: '20px', background: '#0f52ba', color: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '14px', fontWeight: 900, letterSpacing: '1px' }}>ADD NEW REFERRER</span>
              <button onClick={() => setIsAddingReferrer(false)} style={{ background: 'none', border: 'none', color: 'white', fontSize: '18px', cursor: 'pointer' }}>✕</button>
            </div>
            <form onSubmit={handleAddReferrer} style={{ padding: '25px' }}>
              <div className="form-group" style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>FULL NAME</label>
                <input 
                  type="text" 
                  required 
                  placeholder="e.g. Dr. John Doe"
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  value={newReferrer.name}
                  onChange={e => setNewReferrer({...newReferrer, name: e.target.value})}
                />
              </div>
              <div className="form-group" style={{ marginBottom: '15px' }}>
                <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>CONTACT NUMBER (MOBILE) — OPTIONAL</label>
                <input
                  type="tel"
                  placeholder="e.g. 9876543210 (optional)"
                  style={{
                    width: '100%',
                    padding: '10px',
                    borderRadius: '8px',
                    border: '1.5px solid #cbd5e1',
                    marginBottom: '4px',
                    outline: 'none',
                    transition: 'border-color 0.2s'
                  }}
                  value={newReferrer.contact}
                  onChange={e => setNewReferrer({...newReferrer, contact: e.target.value})}
                />
                <span style={{ fontSize: '9px', color: '#64748b', display: 'block', fontWeight: 700 }}>
                  Optional — leave blank if not known.
                </span>
              </div>
              <div className="form-group" style={{ marginBottom: '20px' }}>
                <label style={{ fontSize: '10px', fontWeight: 800, color: '#64748b' }}>ADDRESS / CLINIC</label>
                <input 
                  type="text" 
                  placeholder="City, Area"
                  style={{ width: '100%', padding: '10px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  value={newReferrer.address}
                  onChange={e => setNewReferrer({...newReferrer, address: e.target.value})}
                />
              </div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <button type="button" onClick={() => setIsAddingReferrer(false)} style={{ flex: 1, padding: '12px', borderRadius: '10px', border: '1px solid #dee2e6', background: 'white', fontWeight: 800, cursor: 'pointer' }}>CANCEL</button>
                <button type="submit" className="gamified-btn" style={{ flex: 2, padding: '12px' }}>SAVE REFERRER</button>
              </div>
            </form>
          </div>
        </div>
      )}
      
      <Suspense fallback={null}>
        <ReportPreviewModal
          isOpen={isPreviewOpen}
          onClose={() => { setIsPreviewOpen(false); setPreviewServiceId(null); }}
          doctorId={previewAppointment?.doctorId}
          appointmentId={previewAppointment?.appointmentId || previewAppointment?.id}
          // Multi-service rollout — the per-service "Print prescription"
          // button from the expanded row passes a service id here so the
          // modal's patient banner + thank-you line name THAT service
          // line, not the visit's primary scalar.
          appointmentServiceId={previewServiceId}
          patientData={previewAppointment}
          reportContent={previewReport}
        />
      </Suspense>

      {/* Premium Glassmorphic Error Dialog Modal */}
      {errorModal.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.4)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          animation: 'fadeIn 0.25s ease-out'
        }}>
          <div style={{
            background: 'rgba(255, 255, 255, 0.85)',
            border: '1px solid rgba(239, 68, 68, 0.2)',
            borderRadius: '24px',
            padding: '30px',
            width: '100%',
            maxWidth: '440px',
            boxShadow: '0 25px 50px -12px rgba(239, 68, 68, 0.15), 0 0 40px rgba(0, 0, 0, 0.05)',
            textAlign: 'center',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            transform: 'scale(1)',
            transition: 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
            color: '#1e293b'
          }}>
            <div style={{
              width: '64px',
              height: '64px',
              background: '#fef2f2',
              border: '1px solid #fee2e2',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              boxShadow: '0 8px 16px rgba(239, 68, 68, 0.1)'
            }}>
              <span style={{ fontSize: '32px' }}>🔒</span>
            </div>
            
            <h3 style={{
              fontSize: '20px',
              fontWeight: 950,
              color: '#991b1b',
              margin: '0 0 10px 0',
              letterSpacing: '-0.025em'
            }}>
              {errorModal.title}
            </h3>
            
            <p style={{
              fontSize: '14px',
              color: '#475569',
              lineHeight: '1.6',
              margin: '0 0 24px 0',
              fontWeight: 650
            }}>
              {errorModal.message}
            </p>
            
            <button
              onClick={() => setErrorModal({ isOpen: false, title: '', message: '' })}
              style={{
                width: '100%',
                padding: '14px 20px',
                borderRadius: '14px',
                border: 'none',
                background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                color: '#ffffff',
                fontWeight: 800,
                fontSize: '14px',
                cursor: 'pointer',
                boxShadow: '0 10px 15px -3px rgba(220, 38, 38, 0.3)',
                transition: 'all 0.2s ease',
              }}
              onMouseEnter={(e) => {
                e.target.style.transform = 'translateY(-1px)';
                e.target.style.boxShadow = '0 12px 20px -3px rgba(220, 38, 38, 0.4)';
              }}
              onMouseLeave={(e) => {
                e.target.style.transform = 'none';
                e.target.style.boxShadow = '0 10px 15px -3px rgba(220, 38, 38, 0.3)';
              }}
            >
              Acknowledge & Close
            </button>
          </div>
        </div>
      )}

      {/* Premium Glassmorphic Cancel Confirmation Modal */}
      {changeRefModal.isOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99999, padding: '16px',
          animation: 'fadeIn 0.25s ease-out'
        }}>
          <div style={{ background: '#ffffff', borderRadius: '24px', padding: '28px', width: '100%', maxWidth: '460px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
            <div style={{ fontSize: '34px', textAlign: 'center', marginBottom: '6px' }}>↪</div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: '#0f172a', textAlign: 'center' }}>Change referred by</h3>
            <p style={{ fontSize: '12.5px', color: '#475569', textAlign: 'center', marginTop: '6px', lineHeight: 1.5 }}>
              Currently referred by <strong style={{ color: '#0f172a' }}>{changeRefModal.currentReferrer || '—'}</strong>. The referral commission will move to the new referrer.
            </p>

            {changeRefModal.phase === 'edit' ? (
              <>
                <label style={{ display: 'block', fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginTop: '18px', marginBottom: '6px' }}>NEW REFERRER NAME</label>
                <input
                  autoFocus
                  value={changeRefModal.newName}
                  onChange={e => setChangeRefModal(s => ({ ...s, newName: e.target.value }))}
                  placeholder="Type or pick a referrer…"
                  style={{ width: '100%', padding: '12px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '14px', boxSizing: 'border-box', fontFamily: 'inherit' }}
                />
                {/* Custom suggestion list — reliable across browsers/Electron,
                    unlike a native <datalist>. Filters the referrer roster; an
                    exact match hides the list. Click fills name + contact + type. */}
                {(() => {
                  const q = (changeRefModal.newName || '').trim().toLowerCase();
                  const pool = (changeRefOptions || []).filter(r => (r.name || '').trim());
                  const matches = (q.length === 0
                    ? pool
                    : pool.filter(r => (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q)
                  ).slice(0, 8);
                  if (matches.length === 0) return null;
                  return (
                    <div style={{ marginTop: '6px', maxHeight: '180px', overflowY: 'auto', border: '1px solid #e2e8f0', borderRadius: '12px', background: 'white' }}>
                      {matches.map(r => (
                        <button
                          key={r.referrerId || r.id || r.name}
                          type="button"
                          onClick={() => setChangeRefModal(s => ({
                            ...s,
                            newName: r.name,
                            newContact: r.contact || s.newContact,
                            isDoctor: r.isDoctor !== false,
                            email: r.email || '',
                            specialty: r.specialty || '',
                            degree: r.degree || '',
                            address: r.address || '',
                            supportedByDoctor: r.isDoctor === false ? (r.supportedByDoctor || '') : '',
                          }))}
                          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', width: '100%', textAlign: 'left', padding: '10px 12px', border: 'none', borderBottom: '1px solid #f1f5f9', background: 'white', cursor: 'pointer', fontSize: '13px' }}
                        >
                          <span style={{ fontWeight: 700, color: '#1e293b' }}>{r.name}{r.isDoctor === false ? ' · agent' : ''}</span>
                          {r.contact ? <span style={{ fontSize: '11px', color: '#94a3b8' }}>{r.contact}</span> : null}
                        </button>
                      ))}
                    </div>
                  );
                })()}

                {/* Quick "Self" — change the referrer to a walk-in (no commission). */}
                <button
                  type="button"
                  onClick={() => setChangeRefModal(s => ({ ...s, newName: 'Self', newContact: '', isDoctor: false }))}
                  style={{ marginTop: '8px', padding: '8px 14px', borderRadius: '20px',
                    border: (changeRefModal.newName || '').trim().toLowerCase() === 'self' ? '1.5px solid #0f52ba' : '1px solid #dbeafe',
                    background: (changeRefModal.newName || '').trim().toLowerCase() === 'self' ? '#0f52ba' : '#f0f7ff',
                    color: (changeRefModal.newName || '').trim().toLowerCase() === 'self' ? 'white' : '#0f52ba',
                    fontSize: '11px', fontWeight: 900, cursor: 'pointer', letterSpacing: '0.3px' }}
                >🏥 Self / walk-in · no commission</button>

                {/* Doctor / referrer address — shown when the typed name matches a
                    referrer on the roster, so the user can confirm the right person. */}
                {(() => {
                  const name = String(changeRefModal.newName || '').trim().toLowerCase();
                  if (!name || name === 'self') return null;
                  const match = (changeRefOptions || []).find(r => String(r.name || '').trim().toLowerCase() === name);
                  if (!match) return null;
                  return (
                    <div style={{ marginTop: '8px', fontSize: '11.5px', color: '#475569', lineHeight: 1.5, background: '#f8fafc', border: '1px dashed #e2e8f0', borderRadius: '10px', padding: '9px 11px' }}>
                      <span style={{ fontWeight: 900, color: '#94a3b8', fontSize: '9px', letterSpacing: '0.5px' }}>{match.isDoctor !== false ? 'DOCTOR' : 'REFERRER'} ADDRESS</span>
                      <div style={{ marginTop: '2px' }}>{match.address ? match.address : <span style={{ color: '#cbd5e1' }}>No address on file</span>}</div>
                    </div>
                  );
                })()}

                {/* Type + details — hidden for Self (walk-in, no commission). Matches
                    the booking flow: Doctor vs Other person, with a supporting doctor. */}
                {changeRefModal.newName.trim() && String(changeRefModal.newName).trim().toLowerCase() !== 'self' && (
                  <>
                    <div style={{ marginTop: '14px' }}>
                      <div style={{ fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginBottom: '7px' }}>WHO IS THE REFERRAL?</div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        {[{ k: true, icon: '👨‍⚕️', label: 'Doctor' }, { k: false, icon: '👤', label: 'Other person' }].map(opt => {
                          const active = changeRefModal.isDoctor === opt.k;
                          return (
                            <button key={String(opt.k)} type="button"
                              onClick={() => setChangeRefModal(s => ({ ...s, isDoctor: opt.k }))}
                              style={{ flex: 1, padding: '12px 10px', borderRadius: '12px', border: `1.5px solid ${active ? '#0f52ba' : '#dee2e6'}`, background: active ? '#eff6ff' : 'white', color: active ? '#0f52ba' : '#64748b', fontSize: '12px', fontWeight: 800, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '4px' }}>
                              <span style={{ fontSize: '18px' }}>{opt.icon}</span>{opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', marginTop: '12px' }}>
                      <input value={changeRefModal.newContact} onChange={e => setChangeRefModal(s => ({ ...s, newContact: e.target.value }))} placeholder="Mobile (optional)"
                        style={{ flex: 1, padding: '11px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                      <input type="email" value={changeRefModal.email || ''} onChange={e => setChangeRefModal(s => ({ ...s, email: e.target.value }))} placeholder="Email (optional)"
                        style={{ flex: 1, padding: '11px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                    </div>

                    {/* Doctor → speciality + degree (parity with booking). */}
                    {changeRefModal.isDoctor !== false && (
                      <div style={{ display: 'flex', gap: '8px', marginTop: '10px' }}>
                        <input value={changeRefModal.specialty || ''} onChange={e => setChangeRefModal(s => ({ ...s, specialty: e.target.value }))} placeholder="Speciality (optional)"
                          style={{ flex: 1, padding: '11px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                        <input value={changeRefModal.degree || ''} onChange={e => setChangeRefModal(s => ({ ...s, degree: e.target.value }))} placeholder="Degree (optional)"
                          style={{ flex: 1, padding: '11px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                      </div>
                    )}

                    {/* Other person → the doctor they collect for (mandatory). */}
                    {changeRefModal.isDoctor === false && (() => {
                      const missing = !String(changeRefModal.supportedByDoctor || '').trim();
                      return (
                      <div style={{ marginTop: '12px', padding: '12px', borderRadius: '12px', border: `1.5px dashed ${missing ? '#f59e0b' : '#bfdbfe'}`, background: missing ? '#fffbeb' : '#f5f9ff' }}>
                        <div style={{ fontSize: '9px', fontWeight: 900, color: '#0f52ba', letterSpacing: '0.6px', textTransform: 'uppercase', marginBottom: '7px', display: 'flex', alignItems: 'center', gap: '5px' }}>
                          <span>👨‍⚕️</span> Referring doctor <span style={{ color: '#e11d48' }}>*</span>
                          <span style={{ fontSize: '8px', fontWeight: 800, color: '#b45309' }}>required</span>
                        </div>
                        <div style={{ position: 'relative' }}>
                          <input value={changeRefModal.supportedByDoctor || ''} onChange={e => setChangeRefModal(s => ({ ...s, supportedByDoctor: e.target.value }))}
                            placeholder="Supporting doctor name — search or type"
                            style={{ width: '100%', padding: '11px', border: `1.5px solid ${missing ? '#f59e0b' : '#dee2e6'}`, borderRadius: '10px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                          {(() => {
                            const q = String(changeRefModal.supportedByDoctor || '').trim().toLowerCase();
                            if (q.length < 1) return null;
                            const matches = (changeRefOptions || []).filter(r => r.isDoctor !== false && (r.name || '').toLowerCase().includes(q) && (r.name || '').toLowerCase() !== q).slice(0, 5);
                            if (matches.length === 0) return null;
                            return (
                              <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 40, background: 'white', border: '1px solid #e2e8f0', borderRadius: '10px', boxShadow: '0 6px 18px rgba(15,23,42,0.12)', marginTop: '4px', maxHeight: '160px', overflowY: 'auto' }}>
                                {matches.map(d => (
                                  <div key={d.referrerId || d.name} onMouseDown={() => setChangeRefModal(s => ({ ...s, supportedByDoctor: d.name, supportedSpecialty: d.specialty || '', supportedDegree: d.degree || '' }))}
                                    style={{ padding: '9px 12px', cursor: 'pointer', borderBottom: '1px solid #f1f5f9' }}>
                                    <div style={{ fontSize: '12px', fontWeight: 700, color: '#1e293b' }}>{d.name}</div>
                                    {(d.specialty || d.degree) && <div style={{ fontSize: '10px', color: '#64748b', marginTop: '1px' }}>{[d.specialty, d.degree].filter(Boolean).join(' · ')}</div>}
                                  </div>
                                ))}
                              </div>
                            );
                          })()}
                        </div>
                        {/* Supporting doctor's profile (parity with booking). */}
                        <div style={{ display: 'flex', gap: '8px', marginTop: '8px' }}>
                          <input value={changeRefModal.supportedSpecialty || ''} onChange={e => setChangeRefModal(s => ({ ...s, supportedSpecialty: e.target.value }))} placeholder="Doctor speciality (optional)"
                            style={{ flex: 1, padding: '10px', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '12.5px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                          <input value={changeRefModal.supportedDegree || ''} onChange={e => setChangeRefModal(s => ({ ...s, supportedDegree: e.target.value }))} placeholder="Doctor degree (optional)"
                            style={{ flex: 1, padding: '10px', border: '1px solid #e2e8f0', borderRadius: '10px', fontSize: '12.5px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                        </div>
                      </div>
                      );
                    })()}

                    {/* Address / clinic (both Doctor and Other person). */}
                    <div style={{ marginTop: '10px' }}>
                      <input value={changeRefModal.address || ''} onChange={e => setChangeRefModal(s => ({ ...s, address: e.target.value }))} placeholder="Address / clinic (optional)"
                        style={{ width: '100%', padding: '11px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', boxSizing: 'border-box', fontFamily: 'inherit' }} />
                    </div>
                  </>
                )}

                {(() => {
                  const isOther = changeRefModal.isDoctor === false && String(changeRefModal.newName).trim().toLowerCase() !== 'self';
                  const supMissing = isOther && !String(changeRefModal.supportedByDoctor || '').trim();
                  const disabled = !changeRefModal.newName.trim() || changeRefModal.submitting || supMissing;
                  return (
                <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
                  <button onClick={() => setChangeRefModal(s => ({ ...s, isOpen: false }))}
                    style={{ flex: 1, padding: '14px', borderRadius: '14px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontWeight: 800, fontSize: '13px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={submitChangeReferrer} disabled={disabled}
                    style={{ flex: 1, padding: '14px', borderRadius: '14px', border: 'none', background: disabled ? '#cbd5e1' : 'linear-gradient(135deg, #1d4ed8, #0f52ba)', color: '#ffffff', fontWeight: 900, fontSize: '13px', cursor: disabled ? 'not-allowed' : 'pointer' }}>{changeRefModal.submitting ? 'Updating…' : 'Update Referrer'}</button>
                </div>
                  );
                })()}
              </>
            ) : (
              <>
                <div style={{ marginTop: '16px', padding: '12px', background: '#fffbeb', border: '1px solid #fde68a', borderRadius: '12px', fontSize: '12.5px', color: '#92400e', lineHeight: 1.5 }}>
                  🔒 Payment was already collected, so changing the referrer to <strong>{changeRefModal.newName.trim()}</strong> needs admin approval.
                </div>
                <label style={{ display: 'block', fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginTop: '16px', marginBottom: '6px' }}>REASON FOR CHANGE</label>
                <textarea
                  autoFocus
                  value={changeRefModal.reason}
                  onChange={e => setChangeRefModal(s => ({ ...s, reason: e.target.value }))}
                  placeholder="e.g. wrong referrer recorded at booking, commission belongs to another doctor…"
                  rows={3}
                  style={{ width: '100%', padding: '12px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }}
                />
                <div style={{ display: 'flex', gap: '10px', marginTop: '18px' }}>
                  <button onClick={() => setChangeRefModal(s => ({ ...s, isOpen: false }))}
                    style={{ flex: 1, padding: '14px', borderRadius: '14px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontWeight: 800, fontSize: '13px', cursor: 'pointer' }}>Cancel</button>
                  <button onClick={submitChangeReferrerApproval} disabled={!changeRefModal.reason.trim() || changeRefModal.submitting}
                    style={{ flex: 1, padding: '14px', borderRadius: '14px', border: 'none', background: (!changeRefModal.reason.trim() || changeRefModal.submitting) ? '#cbd5e1' : 'linear-gradient(135deg, #1d4ed8, #0f52ba)', color: '#ffffff', fontWeight: 900, fontSize: '13px', cursor: (!changeRefModal.reason.trim() || changeRefModal.submitting) ? 'not-allowed' : 'pointer' }}>{changeRefModal.submitting ? 'Sending…' : 'Send for Approval'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {cancelApprovalModal.isOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99999, padding: '16px',
          animation: 'fadeIn 0.25s ease-out'
        }}>
          <div style={{ background: '#ffffff', borderRadius: '24px', padding: '28px', width: '100%', maxWidth: '440px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
            <div style={{ fontSize: '38px', textAlign: 'center', marginBottom: '8px' }}>🔒</div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: '#0f172a', textAlign: 'center' }}>Admin approval needed</h3>
            <p style={{ fontSize: '13px', color: '#475569', textAlign: 'center', marginTop: '8px', lineHeight: 1.55 }}>
              Payment was already collected for <strong style={{ color: '#0f172a' }}>{(cancelApprovalModal.patientName || 'this patient').toUpperCase()}</strong>. To cancel this paid appointment, send it for admin approval with a reason.
            </p>

            {/* Referral-paid deficit warning (item 2) — the centre may have already
                paid the referrer; on cancel that payout is reversed into a
                recoverable deficit against them, so the admin knows refunding the
                patient leaves the centre short until it's recovered. */}
            {(() => {
              const ref = String(cancelApprovalModal.referredBy || '').trim();
              if (!ref || ref.toLowerCase() === 'self') return null;
              return (
                <div style={{ marginTop: '14px', padding: '12px 14px', background: '#fff7ed', border: '1px solid #fed7aa', borderRadius: '12px' }}>
                  <div style={{ fontSize: '11px', fontWeight: 950, color: '#9a3412', letterSpacing: '0.3px', marginBottom: '5px' }}>⚠ REFERRAL MAY BE ALREADY PAID</div>
                  <div style={{ fontSize: '12px', color: '#7c2d12', lineHeight: 1.5 }}>
                    Referred by <strong>{ref}</strong>. If their commission has already been <strong>paid</strong>, cancelling reverses it — the amount is booked as a <strong>recoverable deficit</strong> against {ref} (recovered from future referrals). Refunding the patient leaves the centre short by that amount until recovered. The exact figure shows as {ref}&apos;s deficit in the Referral Hub.
                  </div>
                </div>
              );
            })()}

            <label style={{ display: 'block', fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginTop: '18px', marginBottom: '6px' }}>REASON FOR CANCELLATION</label>
            <textarea
              autoFocus
              value={cancelApprovalModal.reason}
              onChange={e => setCancelApprovalModal(m => ({ ...m, reason: e.target.value }))}
              placeholder="e.g. patient left without the test, duplicate booking, wrong patient…"
              rows={3}
              style={{ width: '100%', padding: '12px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }}
            />
            <div style={{ display: 'flex', gap: '10px', marginTop: '18px' }}>
              <button
                onClick={() => setCancelApprovalModal({ isOpen: false, appointmentId: null, patientName: '', referredBy: '', reason: '', submitting: false })}
                style={{ flex: 1, padding: '14px', borderRadius: '14px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontWeight: 800, fontSize: '13px', cursor: 'pointer' }}
              >Keep Appointment</button>
              <button
                onClick={submitCancelApproval}
                disabled={!cancelApprovalModal.reason.trim() || cancelApprovalModal.submitting}
                style={{ flex: 1, padding: '14px', borderRadius: '14px', border: 'none', background: (!cancelApprovalModal.reason.trim() || cancelApprovalModal.submitting) ? '#cbd5e1' : 'linear-gradient(135deg, #0f52ba, #061a40)', color: '#ffffff', fontWeight: 900, fontSize: '13px', cursor: (!cancelApprovalModal.reason.trim() || cancelApprovalModal.submitting) ? 'not-allowed' : 'pointer' }}
              >{cancelApprovalModal.submitting ? 'Sending…' : 'Send for Approval'}</button>
            </div>
          </div>
        </div>
      )}

      {editApprovalModal.isOpen && (
        <div style={{
          position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
          background: 'rgba(15, 23, 42, 0.45)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)',
          display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 99999, padding: '16px',
          animation: 'fadeIn 0.25s ease-out'
        }}>
          <div style={{ background: '#ffffff', borderRadius: '24px', padding: '28px', width: '100%', maxWidth: '460px', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
            <div style={{ fontSize: '38px', textAlign: 'center', marginBottom: '8px' }}>🔒</div>
            <h3 style={{ margin: 0, fontSize: '18px', fontWeight: 900, color: '#0f172a', textAlign: 'center' }}>Admin approval needed</h3>
            <p style={{ fontSize: '13px', color: '#475569', textAlign: 'center', marginTop: '8px', lineHeight: 1.55 }}>
              You removed a service for <strong style={{ color: '#0f172a' }}>{(editApprovalModal.patientName || 'this patient').toUpperCase()}</strong> whose <strong>referral commission was already paid</strong>. Sending this for approval lets an admin apply the change — the paid cut is clawed back from the referrer and any overpaid amount is returned to the patient.
            </p>

            {/* How to return the patient's overpayment once approved (Q1 — wallet vs cash). */}
            <label style={{ display: 'block', fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginTop: '18px', marginBottom: '6px' }}>RETURN ANY OVERPAID AMOUNT AS</label>
            <div style={{ display: 'flex', gap: '8px' }}>
              {[['WALLET', '💳 Wallet credit'], ['CASH', '💵 Cash refund']].map(([val, label]) => (
                <button key={val} type="button" onClick={() => setEditApprovalModal(m => ({ ...m, refundMode: val }))}
                  style={{ flex: 1, padding: '11px', borderRadius: '12px', border: editApprovalModal.refundMode === val ? '2px solid #0f52ba' : '1px solid #e2e8f0', background: editApprovalModal.refundMode === val ? '#eff6ff' : 'white', color: editApprovalModal.refundMode === val ? '#1d4ed8' : '#64748b', fontSize: '12px', fontWeight: 900, cursor: 'pointer' }}>
                  {label}
                </button>
              ))}
            </div>

            <label style={{ display: 'block', fontSize: '10px', fontWeight: 950, color: '#64748b', letterSpacing: '0.5px', marginTop: '16px', marginBottom: '6px' }}>REASON FOR THE CHANGE</label>
            <textarea
              autoFocus
              value={editApprovalModal.reason}
              onChange={e => setEditApprovalModal(m => ({ ...m, reason: e.target.value }))}
              placeholder="e.g. service not performed, billed in error, patient declined…"
              rows={3}
              style={{ width: '100%', padding: '12px', border: '1px solid #e2e8f0', borderRadius: '12px', fontSize: '13px', resize: 'vertical', boxSizing: 'border-box', fontFamily: 'inherit' }}
            />
            <div style={{ display: 'flex', gap: '10px', marginTop: '18px' }}>
              <button
                onClick={() => setEditApprovalModal({ isOpen: false, appointmentId: null, patientName: '', message: '', body: null, refundMode: 'WALLET', reason: '', submitting: false })}
                style={{ flex: 1, padding: '14px', borderRadius: '14px', border: '1px solid #cbd5e1', background: '#ffffff', color: '#475569', fontWeight: 800, fontSize: '13px', cursor: 'pointer' }}
              >Keep As-Is</button>
              <button
                onClick={submitEditServicesApproval}
                disabled={!editApprovalModal.reason.trim() || editApprovalModal.submitting}
                style={{ flex: 1, padding: '14px', borderRadius: '14px', border: 'none', background: (!editApprovalModal.reason.trim() || editApprovalModal.submitting) ? '#cbd5e1' : 'linear-gradient(135deg, #0f52ba, #061a40)', color: '#ffffff', fontWeight: 900, fontSize: '13px', cursor: (!editApprovalModal.reason.trim() || editApprovalModal.submitting) ? 'not-allowed' : 'pointer' }}
              >{editApprovalModal.submitting ? 'Sending…' : 'Send for Approval'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Patient-arrived success popup — token + patient + services. */}
      {arrivedModal.open && (
        isMobile ? renderMobileAndroidArrivedModal() : (
        <div onClick={() => setArrivedModal({ open: false, tokenNo: null, patientName: '', services: [] })}
          style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,30,0.55)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100002, padding: '20px', animation: 'fadeIn 0.25s ease-out' }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '420px', background: '#ffffff', borderRadius: '24px', overflow: 'hidden', boxShadow: '0 30px 70px -15px rgba(0,0,0,0.45)' }}>
            <div style={{ padding: '22px 24px', background: 'linear-gradient(135deg,#059669,#047857)', color: 'white', textAlign: 'center' }}>
              <div style={{ fontSize: '34px', lineHeight: 1 }}>✅</div>
              <div style={{ fontSize: '16px', fontWeight: 950, marginTop: '8px', letterSpacing: '-0.3px' }}>Patient Arrived</div>
              <div style={{ fontSize: '12.5px', fontWeight: 700, opacity: 0.9, marginTop: '2px' }}>{(arrivedModal.patientName || 'Patient').toUpperCase()}</div>
            </div>
            <div style={{ padding: '22px 24px' }}>
              {arrivedModal.tokenNo != null ? (
                <div style={{ textAlign: 'center', marginBottom: '18px' }}>
                  <div style={{ fontSize: '9px', fontWeight: 950, color: '#94a3b8', letterSpacing: '1.5px' }}>TODAY&apos;S TOKEN</div>
                  <div style={{ fontSize: '52px', fontWeight: 950, color: '#0f52ba', lineHeight: 1.05, fontVariantNumeric: 'tabular-nums' }}>{formatToken(arrivedModal.tokenNo)}</div>
                </div>
              ) : (
                <div style={{ textAlign: 'center', marginBottom: '14px', fontSize: '12px', fontWeight: 700, color: '#64748b' }}>Token will appear once assigned.</div>
              )}
              {arrivedModal.services && arrivedModal.services.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '18px' }}>
                  <div style={{ fontSize: '9px', fontWeight: 950, color: '#94a3b8', letterSpacing: '1px' }}>SERVICES</div>
                  {arrivedModal.services.map((s, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: '7px', fontSize: '12.5px' }}>
                      <span style={{ flexShrink: 0, padding: '2px 8px', borderRadius: '6px', fontSize: '9px', fontWeight: 950, color: '#0e7490', background: '#ecfeff', border: '1px solid #a5f3fc' }}>{(s.modality || '—').toUpperCase()}</span>
                      <span style={{ fontWeight: 700, color: '#1e293b' }}>{s.serviceName}</span>
                    </div>
                  ))}
                </div>
              )}
              <button onClick={() => setArrivedModal({ open: false, tokenNo: null, patientName: '', services: [] })}
                style={{ width: '100%', padding: '13px', borderRadius: '14px', border: 'none', background: 'linear-gradient(135deg,#059669,#047857)', color: 'white', fontWeight: 900, fontSize: '13px', cursor: 'pointer' }}>Done</button>
            </div>
          </div>
        </div>
        )
      )}

      {/* Appointment-updated success popup — what changed + the new service set. */}
      {editSuccessModal.open && (
        <div onClick={() => setEditSuccessModal({ open: false, patientName: '', changes: [], services: [] })}
          style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,30,0.55)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 100002, padding: '20px', animation: 'fadeIn 0.25s ease-out' }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '440px', background: '#ffffff', borderRadius: '24px', overflow: 'hidden', boxShadow: '0 30px 70px -15px rgba(0,0,0,0.45)' }}>
            <div style={{ padding: '22px 24px', background: 'linear-gradient(135deg,#0f52ba,#1e3a5f)', color: 'white', textAlign: 'center' }}>
              <div style={{ fontSize: '34px', lineHeight: 1 }}>✏️</div>
              <div style={{ fontSize: '16px', fontWeight: 950, marginTop: '8px', letterSpacing: '-0.3px' }}>Appointment Updated</div>
              <div style={{ fontSize: '12.5px', fontWeight: 700, opacity: 0.9, marginTop: '2px' }}>{(editSuccessModal.patientName || 'Patient').toUpperCase()}</div>
            </div>
            <div style={{ padding: '20px 24px' }}>
              <div style={{ fontSize: '9px', fontWeight: 950, color: '#94a3b8', letterSpacing: '1px', marginBottom: '8px' }}>WHAT CHANGED</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '7px', marginBottom: '18px' }}>
                {editSuccessModal.changes.map((c, i) => {
                  const tint = c.type === 'added' ? { color: '#047857', icon: '＋' } : c.type === 'removed' ? { color: '#dc2626', icon: '－' } : { color: '#1d4ed8', icon: '↻' };
                  return (
                    <div key={i} style={{ display: 'flex', alignItems: 'baseline', gap: '8px', fontSize: '12.5px', fontWeight: 700, color: '#1e293b' }}>
                      <span style={{ flexShrink: 0, color: tint.color, fontWeight: 950 }}>{tint.icon}</span>
                      <span>{c.text}</span>
                    </div>
                  );
                })}
              </div>
              <button onClick={() => setEditSuccessModal({ open: false, patientName: '', changes: [], services: [] })}
                style={{ width: '100%', padding: '13px', borderRadius: '14px', border: 'none', background: 'linear-gradient(135deg,#0f52ba,#1e3a5f)', color: 'white', fontWeight: 900, fontSize: '13px', cursor: 'pointer' }}>Done</button>
            </div>
          </div>
        </div>
      )}

      {cancelConfirmModal.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          background: 'rgba(15, 23, 42, 0.4)',
          backdropFilter: 'blur(12px)',
          WebkitBackdropFilter: 'blur(12px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 99999,
          animation: 'fadeIn 0.25s ease-out'
        }}>
          <div style={{
            background: 'rgba(255, 255, 255, 0.85)',
            border: '1px solid rgba(245, 158, 11, 0.2)',
            borderRadius: '24px',
            padding: '30px',
            width: '100%',
            maxWidth: '440px',
            boxShadow: '0 25px 50px -12px rgba(245, 158, 11, 0.15), 0 0 40px rgba(0, 0, 0, 0.05)',
            textAlign: 'center',
            backdropFilter: 'blur(20px)',
            WebkitBackdropFilter: 'blur(20px)',
            transform: 'scale(1)',
            transition: 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)',
            color: '#1e293b'
          }}>
            <div style={{
              width: '64px',
              height: '64px',
              background: '#fffbeb',
              border: '1px solid #fef3c7',
              borderRadius: '50%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 20px',
              boxShadow: '0 8px 16px rgba(245, 158, 11, 0.1)'
            }}>
              <span style={{ fontSize: '32px' }}>⚠️</span>
            </div>
            
            <h3 style={{
              fontSize: '20px',
              fontWeight: 950,
              color: '#b45309',
              margin: '0 0 10px 0',
              letterSpacing: '-0.025em'
            }}>
              {tr('ab.cx.title')}
            </h3>
            
            <p style={{
              fontSize: '14px',
              color: '#475569',
              lineHeight: '1.6',
              margin: '0 0 24px 0',
              fontWeight: 600
            }}>
              {tr('ab.cx.ask')} <strong style={{ color: '#0f172a', fontWeight: 800 }}>{(cancelConfirmModal.patientName || '').toUpperCase()}</strong>?
              <span style={{ display: 'block', marginTop: '8px', fontSize: '12px', color: '#64748b' }}>
                {tr('ab.cx.what')}
              </span>
            </p>

            <div data-testid="cancel-why" style={{ textAlign: 'left', margin: '0 0 20px 0' }}>
              <div style={{ fontSize: '12px', fontWeight: 800, color: '#475569', marginBottom: '8px' }}>{tr('ab.cx.why')}</div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                {[...CANCEL_REASONS, 'other'].map(k => (
                  <button key={k} type="button" aria-pressed={cancelWhy.key === k}
                    onClick={() => setCancelWhy(w => ({ ...w, key: k }))}
                    style={{ minHeight: '40px', padding: '0 14px', borderRadius: '999px', cursor: 'pointer', fontSize: '13px', fontWeight: 700,
                      border: `1.5px solid ${cancelWhy.key === k ? '#0f172a' : '#cbd5e1'}`, background: cancelWhy.key === k ? '#0f172a' : '#ffffff', color: cancelWhy.key === k ? '#ffffff' : '#334155' }}>
                    {tr(`ab.cx.r.${k}`)}
                  </button>
                ))}
              </div>
              {cancelWhy.key === 'other' && (
                <input type="text" autoFocus aria-label={tr('ab.cx.why')} placeholder={tr('ab.cx.type')} value={cancelWhy.text}
                  onChange={e => setCancelWhy(w => ({ ...w, text: e.target.value.slice(0, 120) }))}
                  style={{ marginTop: '10px', width: '100%', boxSizing: 'border-box', height: '44px', borderRadius: '12px', border: '1.5px solid #cbd5e1', padding: '0 12px', fontSize: '14px' }} />
              )}
            </div>
            
            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={() => { setCancelConfirmModal({ isOpen: false, appointmentId: null, patientName: '' }); setCancelWhy({ key: '', text: '' }); }}
                style={{
                  flex: 1,
                  padding: '14px 20px',
                  borderRadius: '14px',
                  border: '1px solid #cbd5e1',
                  background: '#ffffff',
                  color: '#475569',
                  fontWeight: 800,
                  fontSize: '13px',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                }}
                onMouseEnter={(e) => {
                  e.target.style.background = '#f8fafc';
                }}
                onMouseLeave={(e) => {
                  e.target.style.background = '#ffffff';
                }}
              >
                {tr('ab.cx.no')}
              </button>
              
              <button
                data-testid="cancel-yes"
                disabled={cancelWhyText.length < 3}
                onClick={() => {
                  if (cancelWhyText.length < 3) return;
                  handleAction(cancelConfirmModal.appointmentId, 'CANCEL', cancelWhyText);
                  setCancelConfirmModal({ isOpen: false, appointmentId: null, patientName: '' });
                  setCancelWhy({ key: '', text: '' });
                }}
                style={{
                  flex: 1,
                  padding: '14px 20px',
                  borderRadius: '14px',
                  border: 'none',
                  background: 'linear-gradient(135deg, #ef4444, #dc2626)',
                  opacity: cancelWhyText.length < 3 ? 0.45 : 1,
                  color: '#ffffff',
                  fontWeight: 800,
                  fontSize: '13px',
                  cursor: cancelWhyText.length < 3 ? 'not-allowed' : 'pointer',
                  boxShadow: '0 10px 15px -3px rgba(220, 38, 38, 0.3)',
                  transition: 'all 0.2s ease',
                }}
                onMouseEnter={(e) => {
                  e.target.style.transform = 'translateY(-1px)';
                  e.target.style.boxShadow = '0 12px 20px -3px rgba(220, 38, 38, 0.4)';
                }}
                onMouseLeave={(e) => {
                  e.target.style.transform = 'none';
                  e.target.style.boxShadow = '0 10px 15px -3px rgba(220, 38, 38, 0.3)';
                }}
              >
                {tr('ab.cx.yes')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── Universal Notification Modal ─────────────────────────────────────── */}
      {notifModal.isOpen && (() => {
        const NOTIF_CFG = {
          success:  { gradient: 'linear-gradient(135deg,#dcfce7,#bbf7d0)', iconColor: '#16a34a', border: '#bbf7d0', titleColor: '#15803d', shadow: 'rgba(22,163,74,0.22)',   icon: '✓',  btnGrad: 'linear-gradient(135deg,#16a34a,#15803d)', btnShadow: 'rgba(22,163,74,0.4)'   },
          error:    { gradient: 'linear-gradient(135deg,#fee2e2,#fecaca)', iconColor: '#dc2626', border: '#fecaca', titleColor: '#991b1b', shadow: 'rgba(220,38,38,0.22)',   icon: '✕',  btnGrad: 'linear-gradient(135deg,#e11d48,#be123c)', btnShadow: 'rgba(225,29,72,0.4)'   },
          warning:  { gradient: 'linear-gradient(135deg,#fef3c7,#fde68a)', iconColor: '#d97706', border: '#fde68a', titleColor: '#92400e', shadow: 'rgba(217,119,6,0.22)',  icon: '⚠', btnGrad: 'linear-gradient(135deg,#d97706,#b45309)', btnShadow: 'rgba(217,119,6,0.4)'  },
          info:     { gradient: 'linear-gradient(135deg,#dbeafe,#bfdbfe)', iconColor: '#0f52ba', border: '#bfdbfe', titleColor: '#1e40af', shadow: 'rgba(15,82,186,0.22)',  icon: '↻', btnGrad: 'linear-gradient(135deg,#0f52ba,#1e40af)', btnShadow: 'rgba(15,82,186,0.4)'  },
        };
        const cfg = NOTIF_CFG[notifModal.type] || NOTIF_CFG.info;
        return (
          <div
            style={{ position: 'fixed', inset: 0, zIndex: 100001, background: 'rgba(10,22,40,0.6)', backdropFilter: 'blur(12px)', WebkitBackdropFilter: 'blur(12px)', display: 'flex', justifyContent: 'center', alignItems: 'center', animation: 'apptNoticeFade 0.2s ease-out' }}
            onClick={() => setNotifModal(m => ({ ...m, isOpen: false }))}
          >
            <div
              style={{ width: '90%', maxWidth: '440px', background: 'linear-gradient(160deg,#ffffff 0%,#f8fafc 100%)', borderRadius: '28px', border: `1px solid ${cfg.border}`, boxShadow: `0 24px 60px -12px ${cfg.shadow}, 0 0 0 1px rgba(0,0,0,0.04)`, padding: '40px 32px 32px', textAlign: 'center', animation: 'apptNoticePop 0.3s cubic-bezier(0.34,1.56,0.64,1)' }}
              onClick={e => e.stopPropagation()}
            >
              {/* Icon circle */}
              <div style={{ width: '76px', height: '76px', borderRadius: '50%', background: cfg.gradient, border: `2px solid ${cfg.border}`, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 22px', fontSize: '30px', boxShadow: `0 12px 28px -8px ${cfg.shadow}` }}>
                <span style={{ color: cfg.iconColor, fontWeight: 900, lineHeight: 1 }}>{cfg.icon}</span>
              </div>
              {/* Type badge */}
              <div style={{ display: 'inline-block', background: cfg.gradient, border: `1px solid ${cfg.border}`, borderRadius: '8px', padding: '3px 12px', marginBottom: '12px' }}>
                <span style={{ fontSize: '9px', fontWeight: 950, letterSpacing: '2px', color: cfg.titleColor, fontFamily: 'system-ui,sans-serif' }}>
                  {notifModal.type.toUpperCase()}
                </span>
              </div>
              {/* Title */}
              <div style={{ fontSize: '13px', fontWeight: 950, letterSpacing: '1.5px', color: '#0f172a', marginBottom: '12px', fontFamily: 'system-ui,sans-serif', lineHeight: 1.3 }}>
                {notifModal.title}
              </div>
              {/* Divider */}
              <div style={{ width: '40px', height: '3px', background: cfg.gradient, borderRadius: '99px', margin: '0 auto 16px' }} />
              {/* Message */}
              <p style={{ fontSize: '13px', lineHeight: 1.75, color: '#475569', fontWeight: 500, margin: '0 0 28px', fontFamily: 'system-ui,sans-serif' }}>
                {notifModal.message}
              </p>
              {/* Close button */}
              <button
                onClick={() => setNotifModal(m => ({ ...m, isOpen: false }))}
                style={{ width: '100%', padding: '15px', background: cfg.btnGrad, color: 'white', border: 'none', borderRadius: '16px', fontSize: '11px', fontWeight: 950, letterSpacing: '1.5px', cursor: 'pointer', boxShadow: `0 8px 20px -6px ${cfg.btnShadow}`, fontFamily: 'system-ui,sans-serif' }}
                onMouseEnter={e => { e.currentTarget.style.opacity = '0.88'; }}
                onMouseLeave={e => { e.currentTarget.style.opacity = '1'; }}
              >
                UNDERSTOOD
              </button>
            </div>
          </div>
        );
      })()}
      <style>{`
        @keyframes apptNoticeFade { from { opacity: 0 } to { opacity: 1 } }
        @keyframes apptNoticePop  { from { transform: scale(0.88) translateY(20px); opacity: 0 } to { transform: scale(1) translateY(0); opacity: 1 } }
      `}</style>

      {doctorRequestsOpen && deskOld && (
        <DoctorRequestsPanel
          onClose={() => setDoctorRequestsOpen(false)}
          onBook={openNewVisit}
          onPendingCountChange={setDoctorRequestsPendingCount}
        />
      )}
      <BookingsToCheck
        open={doctorRequestsOpen && !deskOld}
        onClose={() => setDoctorRequestsOpen(false)}
        onChange={openNewVisit}
        onBooked={handleVisitBooked}
        onCount={setDoctorRequestsPendingCount}
        serviceRegistry={serviceRegistry}
        referrers={referrers}
        doctors={doctors}
        today={TODAY}
      />
    </div>
  );
}

// A referring doctor's booking request, submitted from their portal link (/r/{id}). Self-contained:
// fetches its own queue (pending first, oldest first; recently decided trailing behind) and lets
// staff decline (with a reason the doctor sees back on their portal) or book it, which hands the
// patient's details to AppointmentBoard's normal New Appointment form via `onBook` — staff still
// complete that form as usual (patient dedup, Lead Specialist, service pricing); this only seeds it.
function DoctorRequestsPanel({ onClose, onBook, onPendingCountChange }) {
  const [requests, setRequests] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [declining, setDeclining] = useState(null); // { id, reason, busy } | null

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiClient.get('/referrers/booking-requests', { params: { includeDecided: true } });
      const rows = res?.data || [];
      setRequests(rows);
      setError(null);
      onPendingCountChange?.(rows.filter(r => r.status === 'PENDING').length);
    } catch (e) {
      console.error('[DOCTOR REQUESTS] Live fetch failed', e);
      setError(!e?.response ? 'Cannot reach the server — please try again.' : 'Could not load doctor requests.');
    } finally {
      setLoading(false);
    }
  }, [onPendingCountChange]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await apiClient.get('/referrers/booking-requests', { params: { includeDecided: true } });
        if (!active) return;
        const rows = res?.data || [];
        setRequests(rows);
        setError(null);
        onPendingCountChange?.(rows.filter(r => r.status === 'PENDING').length);
      } catch (e) {
        if (!active) return;
        console.error('[DOCTOR REQUESTS] Live fetch failed', e);
        setError(!e?.response ? 'Cannot reach the server — please try again.' : 'Could not load doctor requests.');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const confirmDecline = async () => {
    if (!declining || declining.busy) return;
    setDeclining(d => ({ ...d, busy: true }));
    try {
      await apiClient.post(`/referrers/booking-requests/${declining.id}/decline`, { reason: declining.reason || null });
      setDeclining(null);
      load();
    } catch (e) {
      setDeclining(d => ({ ...d, busy: false, err: e?.response?.data?.message || e?.response?.data?.error || 'Could not decline this request.' }));
    }
  };

  const pending = requests.filter(r => r.status === 'PENDING');
  const decided = requests.filter(r => r.status !== 'PENDING');
  const TONE = {
    PENDING: { bg: '#fef3c7', fg: '#b45309' },
    SCHEDULED: { bg: '#dcfce7', fg: '#166534' },
    DECLINED: { bg: '#fee2e2', fg: '#991b1b' },
  };

  const Row = (r) => (
    <div key={r.id} style={{ padding: '13px 16px', borderTop: '1px solid #f1f5f9', display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontSize: '13px', fontWeight: 900, color: '#0f172a' }}>{r.patientName}</span>
          {[r.age, r.gender].filter(Boolean).length > 0 && (
            <span style={{ fontSize: '10.5px', fontWeight: 700, color: '#94a3b8' }}>({[r.age, r.gender].filter(Boolean).join(' · ')})</span>
          )}
          <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '9px', fontWeight: 950, background: (TONE[r.status] || TONE.PENDING).bg, color: (TONE[r.status] || TONE.PENDING).fg }}>{r.status}</span>
        </div>
        <div style={{ fontSize: '11px', fontWeight: 700, color: '#64748b', marginTop: '3px' }}>
          Referred by <b>{r.referrerName}</b>{r.referrerContact ? ` (${r.referrerContact})` : ''}
        </div>
        <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#94a3b8', marginTop: '2px' }}>
          {[r.modality, r.serviceName].filter(Boolean).join(' · ') || 'No service specified'}
          {r.mobile ? ` · 📱 ${r.mobile}` : ''}
          {r.preferredDate ? ` · wants ${r.preferredDate}` : ''}
        </div>
        {r.notes && <div style={{ fontSize: '10.5px', fontWeight: 600, color: '#64748b', marginTop: '4px', fontStyle: 'italic' }}>"{r.notes}"</div>}
        {r.status === 'DECLINED' && r.declineReason && (
          <div style={{ fontSize: '10.5px', fontWeight: 700, color: '#991b1b', marginTop: '4px' }}>Declined: {r.declineReason}</div>
        )}
        {declining?.id === r.id && (
          <div style={{ marginTop: '8px', display: 'flex', gap: '6px', alignItems: 'center' }}>
            <input
              type="text" placeholder="Reason (optional)" value={declining.reason}
              onChange={e => setDeclining(d => ({ ...d, reason: e.target.value }))}
              style={{ flex: 1, padding: '7px 10px', borderRadius: '8px', border: '1px solid #e2e8f0', fontSize: '11.5px', outline: 'none' }}
            />
            <button onClick={confirmDecline} disabled={declining.busy}
              style={{ padding: '7px 12px', borderRadius: '8px', border: 'none', background: '#dc2626', color: 'white', fontSize: '10.5px', fontWeight: 900, cursor: declining.busy ? 'wait' : 'pointer' }}>
              {declining.busy ? 'Declining…' : 'Confirm decline'}
            </button>
            <button onClick={() => setDeclining(null)} disabled={declining.busy}
              style={{ padding: '7px 12px', borderRadius: '8px', border: '1px solid #e2e8f0', background: 'white', color: '#64748b', fontSize: '10.5px', fontWeight: 900, cursor: 'pointer' }}>Cancel</button>
            {declining.err && <span style={{ fontSize: '10px', fontWeight: 700, color: '#b91c1c' }}>{declining.err}</span>}
          </div>
        )}
      </div>
      {r.status === 'PENDING' && declining?.id !== r.id && (
        <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
          <button onClick={() => onBook(r)}
            style={{ padding: '8px 13px', borderRadius: '9px', border: 'none', background: '#0f52ba', color: 'white', fontSize: '10.5px', fontWeight: 900, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            📅 Book
          </button>
          <button onClick={() => setDeclining({ id: r.id, reason: '', busy: false })}
            style={{ padding: '8px 13px', borderRadius: '9px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '10.5px', fontWeight: 900, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            Decline
          </button>
        </div>
      )}
    </div>
  );

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(8,12,30,0.5)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 2000, padding: '20px' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: '640px', maxHeight: '86vh', background: 'white', borderRadius: '20px', overflow: 'hidden', display: 'flex', flexDirection: 'column', boxShadow: '0 40px 90px -20px rgba(2,6,23,0.5)' }}>
        <div style={{ padding: '18px 20px', background: 'linear-gradient(135deg,#0a1628,#0f52ba)', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div>
            <div style={{ fontSize: '10px', fontWeight: 900, letterSpacing: '1.5px', opacity: 0.75 }}>FROM DOCTOR PORTAL LINKS</div>
            <div style={{ fontSize: '16px', fontWeight: 950, marginTop: '2px' }}>Booking requests{pending.length > 0 ? ` · ${pending.length} pending` : ''}</div>
          </div>
          <button onClick={onClose} style={{ border: 'none', background: 'rgba(255,255,255,0.15)', width: '30px', height: '30px', borderRadius: '50%', color: 'white', fontSize: '13px', fontWeight: 900, cursor: 'pointer' }}>✕</button>
        </div>
        <div style={{ overflowY: 'auto', flex: 1 }}>
          {loading ? (
            <div style={{ padding: '50px', textAlign: 'center', color: '#94a3b8', fontSize: '12px', fontWeight: 700 }}>Loading…</div>
          ) : error ? (
            <div style={{ padding: '24px', textAlign: 'center' }}>
              <div style={{ fontSize: '12px', fontWeight: 700, color: '#b91c1c' }}>{error}</div>
              <button onClick={load} style={{ marginTop: '12px', padding: '8px 16px', borderRadius: '9px', border: '1px solid #fecaca', background: '#fef2f2', color: '#b91c1c', fontSize: '11px', fontWeight: 900, cursor: 'pointer' }}>Retry</button>
            </div>
          ) : requests.length === 0 ? (
            <div style={{ padding: '50px', textAlign: 'center', color: '#94a3b8', fontSize: '12px', fontWeight: 700 }}>No booking requests from any referring doctor yet.</div>
          ) : (
            <>{pending.map(Row)}{decided.map(Row)}</>
          )}
        </div>
      </div>
    </div>
  );
}