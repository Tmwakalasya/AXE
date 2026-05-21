import { useEffect, useState } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import {
  lookups,
  recipientRules,
  seedQcIssues,
  seedWarrantyIssues,
  workbookAlignmentNotes,
  type HomeSnapshot,
  type QcIssueRecord,
  type WarrantyIssueRecord,
} from "./data/ecfl";

type View = "overview" | "qc" | "warranty" | "reports" | "dashboard" | "admin";

type Notice = {
  tone: "success" | "info";
  text: string;
};

type BackendStatus = "Connecting" | "Connected" | "Offline" | "Saving";

type NotificationItem = {
  id: string;
  module: "QC" | "Warranty";
  recipient: string;
  email: string;
  subject: string;
  createdAt: string;
  region: string;
  cm: string;
  state: "Queued" | "Ready";
};

type QcDraft = HomeSnapshot & {
  qcWalkDate: string;
  qcResult: string;
  category: string;
  issueDescription: string;
  trade: string;
  severity: string;
  deferredToNho: "Yes" | "No";
  completedBeforeClosing: "Yes" | "No";
  dateCompleted: string;
  notes: string;
};

type WarrantyDraft = HomeSnapshot & {
  homeownerName: string;
  homeClosedDate: string;
  dateReported: string;
  claimType: string;
  category: string;
  issueDescription: string;
  tradeResponsible: string;
  status: string;
  scheduleNotes: string;
  completedDate: string;
  holdDays: string;
  costType: string;
  costAmount: string;
  backchargeAmount: string;
  epoAmount: string;
  resolution: string;
  detailedNotes: string;
};

type QcReport = {
  id: string;
  address: string;
  region: string;
  floorPlan: string;
  cm: string;
  qcWalkDate: string;
  qcResult: string;
  totalIssues: number;
  criticalIssues: number;
  deferredCount: number;
  beforeClosingCount: number;
  photoCount: number;
  categories: string[];
  issueDescriptions: string[];
  summary: string;
};

type WarrantyDigest = {
  id: string;
  address: string;
  region: string;
  floorPlan: string;
  cm: string;
  homeownerName: string;
  openCount: number;
  closedCount: number;
  latestStatus: string;
  latestReportedDate: string;
  totalCost: number;
  summary: string;
  categories: string[];
};

type BreakdownEntry = {
  label: string;
  value: number;
};

type ActivityItem = {
  id: string;
  module: "QC" | "Warranty";
  title: string;
  detail: string;
  date: string;
  severity: string;
};

type ServerState = {
  qcIssues: QcIssueRecord[];
  warrantyIssues: WarrantyIssueRecord[];
  notifications: NotificationItem[];
  updatedAt?: string;
};

const localToday = () => {
  const now = new Date();
  const offset = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offset).toISOString().slice(0, 10);
};

const TODAY = localToday();
const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const MONTH_ONLY = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
});
const CURRENCY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});
const NUMBER = new Intl.NumberFormat("en-US");
const SHORT_TIMESTAMP = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

const viewOptions: Array<{ id: View; label: string; helper: string }> = [
  { id: "overview", label: "Overview", helper: "Daily heartbeat" },
  { id: "qc", label: "QC Intake", helper: "Field walk capture" },
  { id: "warranty", label: "Warranty Intake", helper: "Post-close tracking" },
  { id: "reports", label: "Reports", helper: "Home summaries + routing" },
  { id: "dashboard", label: "Dashboard", helper: "Workbook metrics" },
  { id: "admin", label: "Admin", helper: "Lookups + routing" },
];

const statusTone: Record<string, "success" | "warning" | "critical" | "neutral"> = {
  PASS: "success",
  "CONDITIONAL PASS": "warning",
  FAIL: "critical",
  "ACM DISCRETION": "neutral",
  Open: "warning",
  Scheduled: "neutral",
  "In Progress": "warning",
  Completed: "success",
  Denied: "neutral",
  "On Hold": "critical",
  Waiting: "neutral",
  Queued: "warning",
  Ready: "success",
  Connecting: "warning",
  Connected: "success",
  Offline: "critical",
  Saving: "warning",
  Critical: "critical",
  "Construction Punch": "warning",
  Cosmetic: "neutral",
  "ACM Discretion": "neutral",
};

const legacyCategorySet = new Set(["Drywall and Paint", "Mirrors / Shelves", "Trim", "Yard"]);

const createId = (prefix: string) =>
  `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

const getApiBase = () => {
  if (typeof window === "undefined") {
    return "http://127.0.0.1:4174/api";
  }

  if (window.location.port === "4173") {
    return `${window.location.protocol}//${window.location.hostname}:4174/api`;
  }

  return `${window.location.origin}/api`;
};

const requestJson = async <T,>(path: string, init?: RequestInit) => {
  const response = await fetch(`${getApiBase()}${path}`, init);

  if (!response.ok) {
    let message = `Request failed with status ${response.status}`;

    try {
      const payload = (await response.json()) as { error?: string };
      if (payload.error) {
        message = payload.error;
      }
    } catch {
      // Ignore response parsing errors and fall back to the default message.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
};

const toUtcDate = (value: string) => new Date(`${value}T12:00:00Z`);

const formatDate = (value?: string) => {
  if (!value) {
    return "Not set";
  }

  return SHORT_DATE.format(toUtcDate(value));
};

const monthName = (value: string) => MONTH_ONLY.format(toUtcDate(value));

const yearNumber = (value: string) => toUtcDate(value).getUTCFullYear();

const daysBetween = (start: string, end: string) => {
  const difference = toUtcDate(end).getTime() - toUtcDate(start).getTime();
  return Math.max(Math.round(difference / 86400000), 0);
};

const canonicalWarrantyStatus = (status: string) =>
  status === "Waiting" ? "Scheduled" : status;

const computeWarrantyDaysOpen = (issue: Pick<WarrantyIssueRecord, "dateReported" | "status" | "completedDate" | "holdDays">) => {
  const isClosed = ["Completed", "Denied"].includes(canonicalWarrantyStatus(issue.status));
  const endDate = isClosed && issue.completedDate ? issue.completedDate : TODAY;
  return Math.max(daysBetween(issue.dateReported, endDate) - issue.holdDays, 0);
};

const isInWarranty = (homeClosedDate: string, dateReported: string) =>
  daysBetween(homeClosedDate, dateReported) <= 365;

const uniqueHomeKey = (home: HomeSnapshot) =>
  `${home.region}::${home.address.trim().toLowerCase()}`;

const countBy = <T,>(items: T[], selector: (item: T) => string) => {
  const tallies = new Map<string, number>();

  items.forEach((item) => {
    const label = selector(item) || "Unspecified";
    tallies.set(label, (tallies.get(label) ?? 0) + 1);
  });

  return [...tallies.entries()]
    .map(([label, value]) => ({ label, value }))
    .sort((left, right) => right.value - left.value || left.label.localeCompare(right.label));
};

const sum = (values: number[]) => values.reduce((runningTotal, value) => runningTotal + value, 0);

const qcResultRank: Record<string, number> = {
  FAIL: 4,
  "CONDITIONAL PASS": 3,
  "ACM DISCRETION": 2,
  PASS: 1,
};

const buildQcReports = (issues: QcIssueRecord[]): QcReport[] => {
  const grouped = new Map<string, QcReport>();

  [...issues]
    .sort((left, right) => right.qcWalkDate.localeCompare(left.qcWalkDate))
    .forEach((issue) => {
      const key = `${issue.address}::${issue.qcWalkDate}`;
      const current = grouped.get(key);

      if (!current) {
        grouped.set(key, {
          id: key,
          address: issue.address,
          region: issue.region,
          floorPlan: issue.floorPlan,
          cm: issue.cm,
          qcWalkDate: issue.qcWalkDate,
          qcResult: issue.qcResult,
          totalIssues: 1,
          criticalIssues: issue.severity === "Critical" ? 1 : 0,
          deferredCount: issue.deferredToNho === "Yes" ? 1 : 0,
          beforeClosingCount: issue.completedBeforeClosing === "Yes" ? 1 : 0,
          photoCount: issue.photoLabels.length,
          categories: [issue.category],
          issueDescriptions: [issue.issueDescription],
          summary: "",
        });
        return;
      }

      current.totalIssues += 1;
      current.criticalIssues += issue.severity === "Critical" ? 1 : 0;
      current.deferredCount += issue.deferredToNho === "Yes" ? 1 : 0;
      current.beforeClosingCount += issue.completedBeforeClosing === "Yes" ? 1 : 0;
      current.photoCount += issue.photoLabels.length;
      current.categories = [...new Set([...current.categories, issue.category])];
      current.issueDescriptions.push(issue.issueDescription);
      if (qcResultRank[issue.qcResult] > qcResultRank[current.qcResult]) {
        current.qcResult = issue.qcResult;
      }
    });

  return [...grouped.values()].map((report) => ({
    ...report,
    summary: `${report.totalIssues} issues across ${report.categories.join(", ")}. ${report.deferredCount} routed to NHO and ${report.beforeClosingCount} marked for completion before closing.`,
  }));
};

const buildWarrantyDigests = (issues: WarrantyIssueRecord[]): WarrantyDigest[] => {
  const grouped = new Map<string, WarrantyDigest>();

  [...issues]
    .sort((left, right) => right.dateReported.localeCompare(left.dateReported))
    .forEach((issue) => {
      const key = issue.address;
      const normalizedStatus = canonicalWarrantyStatus(issue.status);
      const isClosed = ["Completed", "Denied"].includes(normalizedStatus);
      const current = grouped.get(key);

      if (!current) {
        grouped.set(key, {
          id: key,
          address: issue.address,
          region: issue.region,
          floorPlan: issue.floorPlan,
          cm: issue.cm,
          homeownerName: issue.homeownerName,
          openCount: isClosed ? 0 : 1,
          closedCount: isClosed ? 1 : 0,
          latestStatus: issue.status,
          latestReportedDate: issue.dateReported,
          totalCost: issue.costAmount + issue.backchargeAmount + issue.epoAmount,
          summary: "",
          categories: issue.category ? [issue.category] : [],
        });
        return;
      }

      current.openCount += isClosed ? 0 : 1;
      current.closedCount += isClosed ? 1 : 0;
      current.totalCost += issue.costAmount + issue.backchargeAmount + issue.epoAmount;
      current.categories = issue.category
        ? [...new Set([...current.categories, issue.category])]
        : current.categories;
      if (issue.dateReported >= current.latestReportedDate) {
        current.latestReportedDate = issue.dateReported;
        current.latestStatus = issue.status;
      }
    });

  return [...grouped.values()].map((digest) => ({
    ...digest,
    summary: `${digest.openCount} open items, ${digest.closedCount} closed items, ${CURRENCY.format(digest.totalCost)} routed through this home history.`,
  }));
};

const buildActivityFeed = (
  qcIssues: QcIssueRecord[],
  warrantyIssues: WarrantyIssueRecord[],
): ActivityItem[] =>
  [
    ...qcIssues.map((issue) => ({
      id: issue.id,
      module: "QC" as const,
      title: `${issue.address} • ${issue.category}`,
      detail: `${issue.trade} | ${issue.qcResult}`,
      date: issue.qcWalkDate,
      severity: issue.severity,
    })),
    ...warrantyIssues.map((issue) => ({
      id: issue.id,
      module: "Warranty" as const,
      title: `${issue.address} • ${issue.category || "Uncategorized"}`,
      detail: `${issue.tradeResponsible} | ${issue.status}`,
      date: issue.dateReported,
      severity: issue.status,
    })),
  ].sort((left, right) => right.date.localeCompare(left.date));

const buildQcNotifications = (issue: QcIssueRecord): NotificationItem[] => {
  const routedRecipients = recipientRules.filter(
    (rule) =>
      (rule.module === "QC" || rule.module === "Shared") &&
      rule.regions.includes(issue.region),
  );

  const cmEmail = `${issue.cm.toLowerCase().replace(/\s+/g, ".")}@ecfl.local`;

  return [
    ...routedRecipients.map((rule) => ({
      id: createId("notify"),
      module: "QC" as const,
      recipient: rule.label,
      email: rule.email,
      subject: `${issue.address} • ${issue.category} • ${issue.qcResult}`,
      createdAt: issue.qcWalkDate,
      region: issue.region,
      cm: issue.cm,
      state: "Queued" as const,
    })),
    {
      id: createId("notify"),
      module: "QC",
      recipient: `${issue.cm} CM`,
      email: cmEmail,
      subject: `${issue.address} • trade follow-up needed`,
      createdAt: issue.qcWalkDate,
      region: issue.region,
      cm: issue.cm,
      state: "Ready",
    },
  ];
};

const buildWarrantyNotifications = (issue: WarrantyIssueRecord): NotificationItem[] => {
  const routedRecipients = recipientRules.filter(
    (rule) =>
      (rule.module === "Warranty" || rule.module === "Shared") &&
      rule.regions.includes(issue.region),
  );

  const cmEmail = `${issue.cm.toLowerCase().replace(/\s+/g, ".")}@ecfl.local`;

  return [
    ...routedRecipients.map((rule) => ({
      id: createId("notify"),
      module: "Warranty" as const,
      recipient: rule.label,
      email: rule.email,
      subject: `${issue.address} • ${issue.claimType} • ${issue.status}`,
      createdAt: issue.dateReported,
      region: issue.region,
      cm: issue.cm,
      state: "Queued" as const,
    })),
    {
      id: createId("notify"),
      module: "Warranty",
      recipient: `${issue.cm} CM`,
      email: cmEmail,
      subject: `${issue.address} • homeowner update required`,
      createdAt: issue.dateReported,
      region: issue.region,
      cm: issue.cm,
      state: "Ready",
    },
  ];
};

const buildSeedNotificationFeed = () => {
  const qcNotifications = [...seedQcIssues]
    .sort((left, right) => right.qcWalkDate.localeCompare(left.qcWalkDate))
    .slice(0, 3)
    .flatMap(buildQcNotifications);

  const warrantyNotifications = [...seedWarrantyIssues]
    .sort((left, right) => right.dateReported.localeCompare(left.dateReported))
    .slice(0, 3)
    .flatMap(buildWarrantyNotifications);

  return [...qcNotifications, ...warrantyNotifications]
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
    .slice(0, 10);
};

const SectionHeading = ({
  eyebrow,
  title,
  copy,
  actions,
}: {
  eyebrow: string;
  title: string;
  copy: string;
  actions?: ReactNode;
}) => (
  <div className="section-heading">
    <div>
      <p className="eyebrow">{eyebrow}</p>
      <h2>{title}</h2>
      <p>{copy}</p>
    </div>
    {actions ? <div className="section-actions">{actions}</div> : null}
  </div>
);

const MetricCard = ({
  label,
  value,
  helper,
  tone = "neutral",
}: {
  label: string;
  value: string;
  helper: string;
  tone?: "success" | "warning" | "critical" | "neutral";
}) => (
  <article className={`metric-card metric-card-${tone}`}>
    <span>{label}</span>
    <strong>{value}</strong>
    <p>{helper}</p>
  </article>
);

const Field = ({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: ReactNode;
}) => (
  <label className="field">
    <span>{label}</span>
    {children}
    {hint ? <small>{hint}</small> : null}
  </label>
);

const TonePill = ({ label }: { label: string }) => (
  <span className={`tone-pill tone-pill-${statusTone[label] ?? "neutral"}`}>{label}</span>
);

const BreakdownCard = ({
  title,
  entries,
  emptyLabel,
}: {
  title: string;
  entries: BreakdownEntry[];
  emptyLabel: string;
}) => (
  <article className="surface">
    <div className="surface-head">
      <h3>{title}</h3>
    </div>
    {entries.length ? (
      <div className="breakdown-list">
        {entries.map((entry) => (
          <div className="breakdown-row" key={`${title}-${entry.label}`}>
            <span>{entry.label}</span>
            <strong>{NUMBER.format(entry.value)}</strong>
          </div>
        ))}
      </div>
    ) : (
      <div className="empty-state">{emptyLabel}</div>
    )}
  </article>
);

function App() {
  const [activeView, setActiveView] = useState<View>("overview");
  const [notice, setNotice] = useState<Notice>({
    tone: "info",
    text: "Workbook-aligned MVP scaffold is live. New QC and warranty issues stay issue-level and update reports instantly.",
  });
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("Connecting");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [pendingAction, setPendingAction] = useState<"qc" | "warranty" | "reset" | "reload" | null>(null);
  const [qcIssues, setQcIssues] = useState<QcIssueRecord[]>(seedQcIssues);
  const [warrantyIssues, setWarrantyIssues] = useState<WarrantyIssueRecord[]>(seedWarrantyIssues);
  const [notifications, setNotifications] = useState<NotificationItem[]>(buildSeedNotificationFeed);
  const [selectedMonth, setSelectedMonth] = useState<string>("All months");
  const [selectedYear, setSelectedYear] = useState<string>("All years");
  const [qcAttachments, setQcAttachments] = useState<string[]>([]);
  const [warrantyAttachments, setWarrantyAttachments] = useState<string[]>([]);
  const [qcDraft, setQcDraft] = useState<QcDraft>({
    address: "554 Garbelman St SW",
    region: "Palm Bay",
    floorPlan: "St Augustine",
    cm: "Dan",
    qcWalkDate: TODAY,
    qcResult: "CONDITIONAL PASS",
    category: "Doors & Windows",
    issueDescription: "",
    trade: "BFS GROUP",
    severity: "Construction Punch",
    deferredToNho: "No",
    completedBeforeClosing: "Yes",
    dateCompleted: "",
    notes: "",
  });
  const [warrantyDraft, setWarrantyDraft] = useState<WarrantyDraft>({
    address: "490 Oakleaf St SW",
    region: "Palm Bay",
    floorPlan: "Palm",
    cm: "Ryan",
    homeownerName: "",
    homeClosedDate: "2026-02-14",
    dateReported: TODAY,
    claimType: "Warranty",
    category: "Plumbing",
    issueDescription: "",
    tradeResponsible: "MECHANICAL ONE LLC",
    status: "Open",
    scheduleNotes: "",
    completedDate: "",
    holdDays: "0",
    costType: "Billable",
    costAmount: "0",
    backchargeAmount: "0",
    epoAmount: "0",
    resolution: "",
    detailedNotes: "",
  });

  const applyServerState = (state: ServerState) => {
    setQcIssues(state.qcIssues);
    setWarrantyIssues(state.warrantyIssues);
    setNotifications(state.notifications);
    setLastSyncedAt(state.updatedAt ?? new Date().toISOString());
  };

  useEffect(() => {
    let cancelled = false;

    const loadServerState = async () => {
      try {
        const state = await requestJson<ServerState>("/state");
        if (cancelled) {
          return;
        }
        applyServerState(state);
        setBackendStatus("Connected");
        setNotice({
          tone: "success",
          text: "Connected to the local ECFL API. New QC and warranty records now persist across refreshes for tomorrow's walkthrough.",
        });
      } catch (error) {
        if (cancelled) {
          return;
        }
        setBackendStatus("Offline");
        setNotice({
          tone: "info",
          text: "The frontend is up, but the backend API is offline. The app is using fallback demo data until the local API is running.",
        });
      }
    };

    void loadServerState();

    return () => {
      cancelled = true;
    };
  }, []);

  const qcReports = buildQcReports(qcIssues);
  const warrantyDigests = buildWarrantyDigests(warrantyIssues);
  const recentActivity = buildActivityFeed(qcIssues, warrantyIssues).slice(0, 8);

  const filteredQcIssues = qcIssues.filter((issue) => {
    const monthMatch =
      selectedMonth === "All months" || issue.inspectionMonth === selectedMonth;
    const yearMatch =
      selectedYear === "All years" || String(issue.year) === selectedYear;
    return monthMatch && yearMatch;
  });

  const filteredWarrantyIssues = warrantyIssues.filter((issue) => {
    const monthMatch = selectedMonth === "All months" || issue.month === selectedMonth;
    const yearMatch =
      selectedYear === "All years" || String(issue.year) === selectedYear;
    return monthMatch && yearMatch;
  });

  const filteredQcReports = buildQcReports(filteredQcIssues);
  const totalQcIssues = filteredQcIssues.length;
  const uniqueQcHomes = new Set(filteredQcIssues.map(uniqueHomeKey)).size;
  const avgDefectsPerHome = uniqueQcHomes ? totalQcIssues / uniqueQcHomes : 0;
  const firstPassRate = filteredQcReports.length
    ? filteredQcReports.filter((report) => report.qcResult === "PASS").length /
      filteredQcReports.length
    : 0;

  const totalWarrantyIssues = filteredWarrantyIssues.length;
  const activeWarrantyIssues = filteredWarrantyIssues.filter(
    (issue) => !["Completed", "Denied"].includes(canonicalWarrantyStatus(issue.status)),
  );
  const closedWarrantyIssues = filteredWarrantyIssues.filter((issue) =>
    ["Completed", "Denied"].includes(canonicalWarrantyStatus(issue.status)),
  );
  const avgWarrantyCycle = closedWarrantyIssues.length
    ? sum(closedWarrantyIssues.map(computeWarrantyDaysOpen)) / closedWarrantyIssues.length
    : 0;
  const totalCost = sum(filteredWarrantyIssues.map((issue) => issue.costAmount));
  const totalBackcharge = sum(filteredWarrantyIssues.map((issue) => issue.backchargeAmount));
  const totalEpo = sum(filteredWarrantyIssues.map((issue) => issue.epoAmount));

  const qcByCategory = countBy(filteredQcIssues, (issue) => issue.category).slice(0, 6);
  const qcByTrade = countBy(filteredQcIssues, (issue) => issue.trade).slice(0, 6);
  const qcByCm = countBy(filteredQcIssues, (issue) => issue.cm);
  const defectsByFloorPlan = countBy(filteredQcIssues, (issue) => issue.floorPlan);
  const warrantyByStatus = countBy(filteredWarrantyIssues, (issue) =>
    canonicalWarrantyStatus(issue.status),
  );
  const warrantyByCategory = countBy(filteredWarrantyIssues, (issue) => issue.category || "Uncategorized").slice(0, 6);
  const openWarrantyByRegion = countBy(activeWarrantyIssues, (issue) => issue.region);

  const qcHomeIssues = qcDraft.address
    ? qcIssues.filter(
        (issue) =>
          issue.address.toLowerCase() === qcDraft.address.trim().toLowerCase(),
      )
    : [];
  const currentWalkIssues = qcHomeIssues.filter(
    (issue) => issue.qcWalkDate === qcDraft.qcWalkDate,
  );
  const currentWalkReport = buildQcReports(currentWalkIssues)[0];

  const warrantyHomeIssues = warrantyDraft.address
    ? warrantyIssues.filter(
        (issue) =>
          issue.address.toLowerCase() === warrantyDraft.address.trim().toLowerCase(),
      )
    : [];
  const openWarrantyForHome = warrantyHomeIssues.filter(
    (issue) => !["Completed", "Denied"].includes(canonicalWarrantyStatus(issue.status)),
  );
  const latestWarrantyForHome = [...warrantyHomeIssues].sort((left, right) =>
    right.dateReported.localeCompare(left.dateReported),
  )[0];

  const importedCategories = [...new Set([...qcIssues, ...warrantyIssues].map((issue) => issue.category).filter(Boolean))];
  const legacyCategories = importedCategories.filter((category) => legacyCategorySet.has(category));

  const updateQcDraft = <K extends keyof QcDraft>(field: K, value: QcDraft[K]) => {
    setQcDraft((current) => ({ ...current, [field]: value }));
  };

  const updateWarrantyDraft = <K extends keyof WarrantyDraft>(
    field: K,
    value: WarrantyDraft[K],
  ) => {
    setWarrantyDraft((current) => ({ ...current, [field]: value }));
  };

  const handleQcAttachmentChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    setQcAttachments(files.map((file) => file.name));
  };

  const handleWarrantyAttachmentChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    setWarrantyAttachments(files.map((file) => file.name));
  };

  const handleQcSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const qcPayload = {
      address: qcDraft.address.trim(),
      region: qcDraft.region,
      floorPlan: qcDraft.floorPlan,
      cm: qcDraft.cm,
      qcWalkDate: qcDraft.qcWalkDate,
      qcResult: qcDraft.qcResult,
      category: qcDraft.category,
      issueDescription: qcDraft.issueDescription.trim(),
      trade: qcDraft.trade,
      severity: qcDraft.severity,
      deferredToNho: qcDraft.deferredToNho,
      completedBeforeClosing: qcDraft.completedBeforeClosing,
      dateCompleted: qcDraft.dateCompleted,
      notes: qcDraft.notes.trim(),
      photoLabels: qcAttachments,
    };

    setPendingAction("qc");
    setBackendStatus("Saving");

    try {
      const result = await requestJson<{ issue: QcIssueRecord; state: ServerState }>(
        "/qc-issues",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(qcPayload),
        },
      );
      applyServerState(result.state);
      setBackendStatus("Connected");
      setNotice({
        tone: "success",
        text: `QC issue logged for ${result.issue.address} and saved through the backend. Home context stays in place so the next item can be captured without retyping the header fields.`,
      });
    } catch (error) {
      const nextIssue: QcIssueRecord = {
        id: createId("qc"),
        ...qcPayload,
        inspectionMonth: monthName(qcDraft.qcWalkDate),
        year: yearNumber(qcDraft.qcWalkDate),
        dateCompleted: qcDraft.dateCompleted || undefined,
      };

      setQcIssues((current) => [nextIssue, ...current]);
      setNotifications((current) => [
        ...buildQcNotifications(nextIssue),
        ...current,
      ].slice(0, 14));
      setBackendStatus("Offline");
      setNotice({
        tone: "info",
        text: `QC issue logged only in the browser because the backend save failed. Start the API before tomorrow's deploy demo so records persist.`,
      });
    }

    setActiveView("qc");
    setQcDraft((current) => ({
      ...current,
      category: "Missing Items",
      issueDescription: "",
      severity: "Construction Punch",
      dateCompleted: "",
      notes: "",
    }));
    setQcAttachments([]);
    setPendingAction(null);
  };

  const handleWarrantySubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const warrantyPayload = {
      address: warrantyDraft.address.trim(),
      region: warrantyDraft.region,
      floorPlan: warrantyDraft.floorPlan,
      cm: warrantyDraft.cm,
      homeownerName: warrantyDraft.homeownerName.trim(),
      homeClosedDate: warrantyDraft.homeClosedDate,
      dateReported: warrantyDraft.dateReported,
      claimType: warrantyDraft.claimType,
      category: warrantyDraft.category,
      issueDescription: warrantyDraft.issueDescription.trim(),
      tradeResponsible: warrantyDraft.tradeResponsible,
      status: warrantyDraft.status,
      scheduleNotes: warrantyDraft.scheduleNotes.trim(),
      completedDate: warrantyDraft.completedDate,
      holdDays: warrantyDraft.holdDays,
      costType: warrantyDraft.costType,
      costAmount: warrantyDraft.costAmount,
      backchargeAmount: warrantyDraft.backchargeAmount,
      epoAmount: warrantyDraft.epoAmount,
      resolution: warrantyDraft.resolution.trim(),
      detailedNotes: warrantyDraft.detailedNotes.trim(),
      attachmentLabels: warrantyAttachments,
    };

    setPendingAction("warranty");
    setBackendStatus("Saving");

    try {
      const result = await requestJson<{ issue: WarrantyIssueRecord; state: ServerState }>(
        "/warranty-issues",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify(warrantyPayload),
        },
      );
      applyServerState(result.state);
      setBackendStatus("Connected");
      setNotice({
        tone: "success",
        text: `Warranty case logged for ${result.issue.address} and saved through the backend. Days-open math now persists with the case history.`,
      });
    } catch (error) {
      const nextIssue: WarrantyIssueRecord = {
        id: createId("warranty"),
        ...warrantyPayload,
        month: monthName(warrantyDraft.dateReported),
        year: yearNumber(warrantyDraft.dateReported),
        completedDate: warrantyDraft.completedDate || undefined,
        holdDays: Number.parseInt(warrantyDraft.holdDays, 10) || 0,
        costAmount: Number.parseFloat(warrantyDraft.costAmount) || 0,
        backchargeAmount: Number.parseFloat(warrantyDraft.backchargeAmount) || 0,
        epoAmount: Number.parseFloat(warrantyDraft.epoAmount) || 0,
      };

      setWarrantyIssues((current) => [nextIssue, ...current]);
      setNotifications((current) => [
        ...buildWarrantyNotifications(nextIssue),
        ...current,
      ].slice(0, 14));
      setBackendStatus("Offline");
      setNotice({
        tone: "info",
        text: "Warranty case was captured only in the browser because the backend save failed. Bring the API online before deployment so records persist after refresh.",
      });
    }

    setActiveView("warranty");
    setWarrantyDraft((current) => ({
      ...current,
      homeownerName: current.homeownerName,
      issueDescription: "",
      scheduleNotes: "",
      completedDate: "",
      holdDays: "0",
      costAmount: "0",
      backchargeAmount: "0",
      epoAmount: "0",
      resolution: "",
      detailedNotes: "",
    }));
    setWarrantyAttachments([]);
    setPendingAction(null);
  };

  const handleReloadState = async () => {
    setPendingAction("reload");
    setBackendStatus("Saving");

    try {
      const state = await requestJson<ServerState>("/state");
      applyServerState(state);
      setBackendStatus("Connected");
      setNotice({
        tone: "success",
        text: "Frontend refreshed from the backend state successfully.",
      });
    } catch (error) {
      setBackendStatus("Offline");
      setNotice({
        tone: "info",
        text: "Could not reload the backend state. Check that the local API server is running.",
      });
    }

    setPendingAction(null);
  };

  const handleResetDemo = async () => {
    setPendingAction("reset");
    setBackendStatus("Saving");

    try {
      const result = await requestJson<{ state: ServerState }>("/reset", {
        method: "POST",
      });
      applyServerState(result.state);
      setBackendStatus("Connected");
      setNotice({
        tone: "success",
        text: "Demo data reset from the backend. You can walk tomorrow's deploy demo from a clean state again.",
      });
    } catch (error) {
      setBackendStatus("Offline");
      setNotice({
        tone: "info",
        text: "Could not reset the backend demo data. Make sure the API server is running before the deploy walkthrough.",
      });
    }

    setPendingAction(null);
  };

  return (
    <div className="app-shell">
      <div className="ambient ambient-sand" />
      <div className="ambient ambient-moss" />

      <header className="hero">
        <div className="hero-copy">
          <p className="eyebrow">ECFL field ops / QC + warranty MVP</p>
          <h1>One issue per row, one workflow from walk-through to dashboard.</h1>
          <p>
            Mobile-first capture for QC inspections and post-close warranty work,
            with shared home metadata, report-ready issue records, notification
            routing, and spreadsheet-aligned analytics.
          </p>
        </div>

        <div className="hero-metrics">
          <MetricCard
            label="QC issues live"
            value={NUMBER.format(qcIssues.length)}
            helper="Issue-level capture with shared home header reuse"
            tone="warning"
          />
          <MetricCard
            label="Open warranty cases"
            value={NUMBER.format(
              warrantyIssues.filter(
                (issue) =>
                  !["Completed", "Denied"].includes(
                    canonicalWarrantyStatus(issue.status),
                  ),
              ).length,
            )}
            helper="Cycle time pauses on hold and stops on closed cases"
            tone="critical"
          />
          <MetricCard
            label="Notification queue"
            value={NUMBER.format(notifications.length)}
            helper="CM, coordinator, and ops routing stays visible"
            tone="neutral"
          />
          <MetricCard
            label="Workbook coverage"
            value={`${lookups.categories.length} vocab sets`}
            helper="Dropdowns, routing, and dashboard filters are scaffolded"
            tone="success"
          />
        </div>
      </header>

      <div className="workspace">
        <aside className="sidebar">
          <nav className="surface nav-surface">
            <p className="eyebrow">Modules</p>
            <div className="nav-list">
              {viewOptions.map((view) => (
                <button
                  className={view.id === activeView ? "nav-button active" : "nav-button"}
                  key={view.id}
                  onClick={() => setActiveView(view.id)}
                  type="button"
                >
                  <strong>{view.label}</strong>
                  <span>{view.helper}</span>
                </button>
              ))}
            </div>
          </nav>

          <article className={`surface notice-card notice-${notice.tone}`}>
            <p className="eyebrow">Status</p>
            <p>{notice.text}</p>
          </article>

          <article className="surface">
            <div className="surface-head">
              <h3>Backend sync</h3>
              <TonePill label={backendStatus} />
            </div>
            <p className="surface-copy">
              Forms now save through the standalone API and persist across
              refreshes when the backend is online.
            </p>
            <small className="surface-copy">
              {lastSyncedAt
                ? `Last sync ${SHORT_TIMESTAMP.format(new Date(lastSyncedAt))}`
                : "Waiting for first successful backend sync."}
            </small>
          </article>

          <article className="surface">
            <div className="surface-head">
              <h3>Routing coverage</h3>
            </div>
            <div className="route-list">
              {recipientRules.map((rule) => (
                <div className="route-row" key={rule.id}>
                  <div>
                    <strong>{rule.label}</strong>
                    <span>{rule.role}</span>
                  </div>
                  <small>{rule.regions.join(" / ")}</small>
                </div>
              ))}
              <div className="route-row">
                <div>
                  <strong>Dynamic CM route</strong>
                  <span>Generated from the selected CM on each issue</span>
                </div>
                <small>Every QC + warranty submission</small>
              </div>
            </div>
          </article>

          <article className="surface">
            <div className="surface-head">
              <h3>Workbook rules</h3>
            </div>
            <ul className="note-list">
              {workbookAlignmentNotes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </article>
        </aside>

        <main className="main-panel">
          {activeView === "overview" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="Overview"
                title="Field capture, reporting, and analytics now share the same spine."
                copy="This standalone app mirrors the workbook logic while shaping it into a field-ready workflow. QC and warranty both inherit the same home metadata, then diverge into issue-specific business rules."
              />

              <div className="card-grid card-grid-three">
                <article className="surface surface-feature">
                  <div className="surface-head">
                    <h3>QC lane</h3>
                    <TonePill label="CONDITIONAL PASS" />
                  </div>
                  <p className="surface-copy">
                    Capture multiple punch items against one address without
                    retyping the home header. Every issue feeds reports,
                    stakeholder routing, and defect metrics by trade, category,
                    CM, and floor plan.
                  </p>
                  <div className="stat-inline-grid">
                    <div>
                      <span>Active reports</span>
                      <strong>{NUMBER.format(qcReports.length)}</strong>
                    </div>
                    <div>
                      <span>Critical items</span>
                      <strong>
                        {NUMBER.format(
                          qcIssues.filter((issue) => issue.severity === "Critical").length,
                        )}
                      </strong>
                    </div>
                  </div>
                </article>

                <article className="surface surface-feature">
                  <div className="surface-head">
                    <h3>Warranty lane</h3>
                    <TonePill label="In Progress" />
                  </div>
                  <p className="surface-copy">
                    Manage homeowner claims, schedule notes, hold days, costs,
                    and closeout outcomes while preserving cycle-time accuracy
                    for management reporting.
                  </p>
                  <div className="stat-inline-grid">
                    <div>
                      <span>Open cases</span>
                      <strong>{NUMBER.format(activeWarrantyIssues.length)}</strong>
                    </div>
                    <div>
                      <span>Closed cases</span>
                      <strong>{NUMBER.format(closedWarrantyIssues.length)}</strong>
                    </div>
                  </div>
                </article>

                <article className="surface surface-feature">
                  <div className="surface-head">
                    <h3>Analytics lane</h3>
                    <TonePill label="Completed" />
                  </div>
                  <p className="surface-copy">
                    Month and year filters match the spreadsheet reporting model,
                    while the dashboard adds cleaner breakdowns for CM, trade,
                    cost exposure, and repeated defect patterns.
                  </p>
                  <div className="stat-inline-grid">
                    <div>
                      <span>Total cost</span>
                      <strong>{CURRENCY.format(sum(warrantyIssues.map((issue) => issue.costAmount)))}</strong>
                    </div>
                    <div>
                      <span>Backcharge</span>
                      <strong>
                        {CURRENCY.format(
                          sum(warrantyIssues.map((issue) => issue.backchargeAmount)),
                        )}
                      </strong>
                    </div>
                  </div>
                </article>
              </div>

              <div className="card-grid card-grid-two">
                <article className="surface">
                  <div className="surface-head">
                    <h3>Recent field activity</h3>
                  </div>
                  <div className="activity-list">
                    {recentActivity.map((item) => (
                      <div className="activity-row" key={item.id}>
                        <div>
                          <span>{item.module}</span>
                          <strong>{item.title}</strong>
                          <p>{item.detail}</p>
                        </div>
                        <div className="activity-meta">
                          <TonePill label={item.severity} />
                          <small>{formatDate(item.date)}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>Import readiness</h3>
                  </div>
                  <div className="stacked-copy">
                    <p>
                      The cleaned workbook and live data sheet are both reflected
                      here. Canonical statuses exist for new entry, while legacy
                      values stay visible for migration review instead of getting
                      silently dropped.
                    </p>
                    <div className="tag-cloud">
                      {legacyCategories.map((category) => (
                        <span className="tag" key={category}>
                          legacy: {category}
                        </span>
                      ))}
                      <span className="tag">status alias: Waiting → Scheduled</span>
                      <span className="tag">issue-level home rollups</span>
                      <span className="tag">dashboard month/year filters</span>
                    </div>
                  </div>
                </article>
              </div>
            </section>
          ) : null}

          {activeView === "qc" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="QC Intake"
                title="Walk the home once, log every issue as its own record."
                copy="The header stays sticky for the current home so a field inspector can keep adding punch items quickly. Each new submission immediately affects report previews and reporting totals."
                actions={
                  <button
                    className="secondary-button"
                    onClick={() => setActiveView("reports")}
                    type="button"
                  >
                    Open reports
                  </button>
                }
              />

              <div className="form-layout">
                <form className="surface form-surface" onSubmit={handleQcSubmit}>
                  <div className="surface-head">
                    <h3>QC issue capture</h3>
                  </div>

                  <div className="form-grid form-grid-two">
                    <Field label="Address">
                      <input
                        onChange={(event) => updateQcDraft("address", event.target.value)}
                        placeholder="Street address"
                        required
                        type="text"
                        value={qcDraft.address}
                      />
                    </Field>

                    <Field label="QC walk date">
                      <input
                        onChange={(event) => updateQcDraft("qcWalkDate", event.target.value)}
                        required
                        type="date"
                        value={qcDraft.qcWalkDate}
                      />
                    </Field>

                    <Field label="Region">
                      <select
                        onChange={(event) => updateQcDraft("region", event.target.value)}
                        value={qcDraft.region}
                      >
                        {lookups.regions.map((region) => (
                          <option key={region} value={region}>
                            {region}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="CM">
                      <select
                        onChange={(event) => updateQcDraft("cm", event.target.value)}
                        value={qcDraft.cm}
                      >
                        {lookups.cms.map((cm) => (
                          <option key={cm} value={cm}>
                            {cm}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Floor plan">
                      <select
                        onChange={(event) => updateQcDraft("floorPlan", event.target.value)}
                        value={qcDraft.floorPlan}
                      >
                        {lookups.floorPlans.map((floorPlan) => (
                          <option key={floorPlan} value={floorPlan}>
                            {floorPlan}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="QC result">
                      <select
                        onChange={(event) => updateQcDraft("qcResult", event.target.value)}
                        value={qcDraft.qcResult}
                      >
                        {lookups.qcResults.map((result) => (
                          <option key={result} value={result}>
                            {result}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Category">
                      <select
                        onChange={(event) => updateQcDraft("category", event.target.value)}
                        value={qcDraft.category}
                      >
                        {lookups.categories.map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Trade">
                      <select
                        onChange={(event) => updateQcDraft("trade", event.target.value)}
                        value={qcDraft.trade}
                      >
                        {lookups.trades.map((trade) => (
                          <option key={trade} value={trade}>
                            {trade}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Severity">
                      <select
                        onChange={(event) => updateQcDraft("severity", event.target.value)}
                        value={qcDraft.severity}
                      >
                        {lookups.severity.map((severity) => (
                          <option key={severity} value={severity}>
                            {severity}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Deferred to NHO">
                      <select
                        onChange={(event) =>
                          updateQcDraft("deferredToNho", event.target.value as "Yes" | "No")
                        }
                        value={qcDraft.deferredToNho}
                      >
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </Field>

                    <Field label="Completed before closing">
                      <select
                        onChange={(event) =>
                          updateQcDraft(
                            "completedBeforeClosing",
                            event.target.value as "Yes" | "No",
                          )
                        }
                        value={qcDraft.completedBeforeClosing}
                      >
                        <option value="Yes">Yes</option>
                        <option value="No">No</option>
                      </select>
                    </Field>

                    <Field label="Date completed" hint="Optional when the field crew closes it on site.">
                      <input
                        onChange={(event) => updateQcDraft("dateCompleted", event.target.value)}
                        type="date"
                        value={qcDraft.dateCompleted}
                      />
                    </Field>
                  </div>

                  <div className="form-grid">
                    <Field label="Issue description">
                      <textarea
                        onChange={(event) =>
                          updateQcDraft("issueDescription", event.target.value)
                        }
                        placeholder="Concise issue title that can appear in a report."
                        required
                        rows={3}
                        value={qcDraft.issueDescription}
                      />
                    </Field>

                    <Field label="Inspector notes">
                      <textarea
                        onChange={(event) => updateQcDraft("notes", event.target.value)}
                        placeholder="Context, trade handoff details, NHO notes, or completion expectations."
                        rows={4}
                        value={qcDraft.notes}
                      />
                    </Field>

                    <Field label="Photos / attachments" hint="Prototype stores selected file names for report preview and routing context.">
                      <input accept="image/*" multiple onChange={handleQcAttachmentChange} type="file" />
                    </Field>
                    {qcAttachments.length ? (
                      <div className="tag-cloud">
                        {qcAttachments.map((attachment) => (
                          <span className="tag" key={attachment}>
                            {attachment}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="actions-row">
                    <button
                      className="primary-button"
                      disabled={pendingAction === "qc"}
                      type="submit"
                    >
                      {pendingAction === "qc" ? "Saving QC issue..." : "Log QC issue"}
                    </button>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        setNotice({
                          tone: "info",
                          text: "Header fields are intentionally preserved between QC submissions so the inspector can keep walking the same home without repeating address metadata.",
                        })
                      }
                      type="button"
                    >
                      Why copy-forward matters
                    </button>
                  </div>
                </form>

                <div className="stack-column">
                  <article className="surface">
                    <div className="surface-head">
                      <h3>Current home snapshot</h3>
                    </div>
                    <div className="stat-inline-grid">
                      <div>
                        <span>Issues on this home</span>
                        <strong>{NUMBER.format(qcHomeIssues.length)}</strong>
                      </div>
                      <div>
                        <span>Current walk items</span>
                        <strong>{NUMBER.format(currentWalkIssues.length)}</strong>
                      </div>
                      <div>
                        <span>Critical issues</span>
                        <strong>
                          {NUMBER.format(
                            currentWalkIssues.filter((issue) => issue.severity === "Critical").length,
                          )}
                        </strong>
                      </div>
                    </div>
                    <p className="surface-copy">
                      Walk date will derive the reporting month and year
                      automatically: <strong>{monthName(qcDraft.qcWalkDate)} {yearNumber(qcDraft.qcWalkDate)}</strong>.
                    </p>
                  </article>

                  <article className="surface">
                    <div className="surface-head">
                      <h3>Current walk report preview</h3>
                    </div>
                    {currentWalkReport ? (
                      <div className="report-preview">
                        <div className="report-head">
                          <div>
                            <strong>{currentWalkReport.address}</strong>
                            <span>
                              {currentWalkReport.floorPlan} • {currentWalkReport.region} • CM {currentWalkReport.cm}
                            </span>
                          </div>
                          <TonePill label={currentWalkReport.qcResult} />
                        </div>
                        <p>{currentWalkReport.summary}</p>
                        <div className="tag-cloud">
                          {currentWalkReport.categories.map((category) => (
                            <span className="tag" key={category}>
                              {category}
                            </span>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="empty-state">
                        Start logging issues to see the report card build itself.
                      </div>
                    )}
                  </article>

                  <article className="surface">
                    <div className="surface-head">
                      <h3>Recent issues for this address</h3>
                    </div>
                    {qcHomeIssues.length ? (
                      <div className="mini-list">
                        {qcHomeIssues.slice(0, 4).map((issue) => (
                          <div className="mini-row" key={issue.id}>
                            <div>
                              <strong>{issue.category}</strong>
                              <p>{issue.issueDescription}</p>
                            </div>
                            <TonePill label={issue.severity} />
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="empty-state">No QC issues logged for this home yet.</div>
                    )}
                  </article>
                </div>
              </div>
            </section>
          ) : null}

          {activeView === "warranty" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="Warranty Intake"
                title="Track homeowner issues with status, cycle time, and cost visibility."
                copy="Warranty uses the same home spine as QC, then layers on homeowner context, scheduling notes, hold logic, and cost fields for reporting."
                actions={
                  <button
                    className="secondary-button"
                    onClick={() => setActiveView("dashboard")}
                    type="button"
                  >
                    Open dashboard
                  </button>
                }
              />

              <div className="form-layout">
                <form className="surface form-surface" onSubmit={handleWarrantySubmit}>
                  <div className="surface-head">
                    <h3>Warranty case capture</h3>
                  </div>

                  <div className="form-grid form-grid-two">
                    <Field label="Address">
                      <input
                        onChange={(event) => updateWarrantyDraft("address", event.target.value)}
                        required
                        type="text"
                        value={warrantyDraft.address}
                      />
                    </Field>

                    <Field label="Date reported">
                      <input
                        onChange={(event) => updateWarrantyDraft("dateReported", event.target.value)}
                        required
                        type="date"
                        value={warrantyDraft.dateReported}
                      />
                    </Field>

                    <Field label="Region">
                      <select
                        onChange={(event) => updateWarrantyDraft("region", event.target.value)}
                        value={warrantyDraft.region}
                      >
                        {lookups.regions.map((region) => (
                          <option key={region} value={region}>
                            {region}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="CM">
                      <select
                        onChange={(event) => updateWarrantyDraft("cm", event.target.value)}
                        value={warrantyDraft.cm}
                      >
                        {lookups.cms.map((cm) => (
                          <option key={cm} value={cm}>
                            {cm}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Floor plan">
                      <select
                        onChange={(event) => updateWarrantyDraft("floorPlan", event.target.value)}
                        value={warrantyDraft.floorPlan}
                      >
                        {lookups.floorPlans.map((floorPlan) => (
                          <option key={floorPlan} value={floorPlan}>
                            {floorPlan}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Home closed date">
                      <input
                        onChange={(event) => updateWarrantyDraft("homeClosedDate", event.target.value)}
                        required
                        type="date"
                        value={warrantyDraft.homeClosedDate}
                      />
                    </Field>

                    <Field label="Homeowner">
                      <input
                        onChange={(event) =>
                          updateWarrantyDraft("homeownerName", event.target.value)
                        }
                        placeholder="Name or contact"
                        required
                        type="text"
                        value={warrantyDraft.homeownerName}
                      />
                    </Field>

                    <Field label="Claim type">
                      <select
                        onChange={(event) => updateWarrantyDraft("claimType", event.target.value)}
                        value={warrantyDraft.claimType}
                      >
                        {lookups.claimTypes.map((claimType) => (
                          <option key={claimType} value={claimType}>
                            {claimType}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Category">
                      <select
                        onChange={(event) => updateWarrantyDraft("category", event.target.value)}
                        value={warrantyDraft.category}
                      >
                        {lookups.categories.map((category) => (
                          <option key={category} value={category}>
                            {category}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Trade responsible">
                      <select
                        onChange={(event) =>
                          updateWarrantyDraft("tradeResponsible", event.target.value)
                        }
                        value={warrantyDraft.tradeResponsible}
                      >
                        {lookups.trades.map((trade) => (
                          <option key={trade} value={trade}>
                            {trade}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Status">
                      <select
                        onChange={(event) => updateWarrantyDraft("status", event.target.value)}
                        value={warrantyDraft.status}
                      >
                        {lookups.warrantyStatuses
                          .filter((status) => status !== "Waiting")
                          .map((status) => (
                            <option key={status} value={status}>
                              {status}
                            </option>
                          ))}
                      </select>
                    </Field>

                    <Field label="Completed date" hint="Used when status closes the case.">
                      <input
                        onChange={(event) => updateWarrantyDraft("completedDate", event.target.value)}
                        type="date"
                        value={warrantyDraft.completedDate}
                      />
                    </Field>

                    <Field label="Hold days">
                      <input
                        min="0"
                        onChange={(event) => updateWarrantyDraft("holdDays", event.target.value)}
                        step="1"
                        type="number"
                        value={warrantyDraft.holdDays}
                      />
                    </Field>

                    <Field label="Cost type">
                      <select
                        onChange={(event) => updateWarrantyDraft("costType", event.target.value)}
                        value={warrantyDraft.costType}
                      >
                        {lookups.costTypes.map((costType) => (
                          <option key={costType} value={costType}>
                            {costType}
                          </option>
                        ))}
                      </select>
                    </Field>

                    <Field label="Cost amount">
                      <input
                        min="0"
                        onChange={(event) => updateWarrantyDraft("costAmount", event.target.value)}
                        step="0.01"
                        type="number"
                        value={warrantyDraft.costAmount}
                      />
                    </Field>

                    <Field label="Backcharge amount">
                      <input
                        min="0"
                        onChange={(event) =>
                          updateWarrantyDraft("backchargeAmount", event.target.value)
                        }
                        step="0.01"
                        type="number"
                        value={warrantyDraft.backchargeAmount}
                      />
                    </Field>

                    <Field label="EPO amount">
                      <input
                        min="0"
                        onChange={(event) => updateWarrantyDraft("epoAmount", event.target.value)}
                        step="0.01"
                        type="number"
                        value={warrantyDraft.epoAmount}
                      />
                    </Field>
                  </div>

                  <div className="form-grid">
                    <Field label="Issue description">
                      <textarea
                        onChange={(event) =>
                          updateWarrantyDraft("issueDescription", event.target.value)
                        }
                        placeholder="Short claim description that can show in dashboards and report exports."
                        required
                        rows={3}
                        value={warrantyDraft.issueDescription}
                      />
                    </Field>

                    <Field label="Schedule notes / updates">
                      <textarea
                        onChange={(event) =>
                          updateWarrantyDraft("scheduleNotes", event.target.value)
                        }
                        placeholder="Appointment status, trade follow-up, homeowner communication, or hold reason."
                        rows={3}
                        value={warrantyDraft.scheduleNotes}
                      />
                    </Field>

                    <Field label="Resolution">
                      <textarea
                        onChange={(event) => updateWarrantyDraft("resolution", event.target.value)}
                        placeholder="How the case will close or what the homeowner should expect next."
                        rows={2}
                        value={warrantyDraft.resolution}
                      />
                    </Field>

                    <Field label="Detailed notes">
                      <textarea
                        onChange={(event) =>
                          updateWarrantyDraft("detailedNotes", event.target.value)
                        }
                        placeholder="Anything that should remain in the case file for long-form history."
                        rows={4}
                        value={warrantyDraft.detailedNotes}
                      />
                    </Field>

                    <Field label="Photos / attachments">
                      <input accept="image/*" multiple onChange={handleWarrantyAttachmentChange} type="file" />
                    </Field>
                    {warrantyAttachments.length ? (
                      <div className="tag-cloud">
                        {warrantyAttachments.map((attachment) => (
                          <span className="tag" key={attachment}>
                            {attachment}
                          </span>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <div className="actions-row">
                    <button
                      className="primary-button"
                      disabled={pendingAction === "warranty"}
                      type="submit"
                    >
                      {pendingAction === "warranty"
                        ? "Saving warranty issue..."
                        : "Log warranty issue"}
                    </button>
                    <button
                      className="secondary-button"
                      onClick={() =>
                        setNotice({
                          tone: "info",
                          text: "Warranty cycle time is derived, not typed manually. The prototype recalculates days open using report date, close date, and any hold days you enter.",
                        })
                      }
                      type="button"
                    >
                      Explain days open
                    </button>
                  </div>
                </form>

                <div className="stack-column">
                  <article className="surface">
                    <div className="surface-head">
                      <h3>Case snapshot</h3>
                    </div>
                    <div className="stat-inline-grid">
                      <div>
                        <span>Open cases for home</span>
                        <strong>{NUMBER.format(openWarrantyForHome.length)}</strong>
                      </div>
                      <div>
                        <span>In warranty?</span>
                        <strong>
                          {isInWarranty(
                            warrantyDraft.homeClosedDate,
                            warrantyDraft.dateReported,
                          )
                            ? "Yes"
                            : "No"}
                        </strong>
                      </div>
                      <div>
                        <span>Derived month / year</span>
                        <strong>
                          {monthName(warrantyDraft.dateReported)} {yearNumber(warrantyDraft.dateReported)}
                        </strong>
                      </div>
                    </div>
                    <p className="surface-copy">
                      If this case closes, the app will stop the warranty clock.
                      If it goes on hold, the hold days remain excluded from
                      cycle-time reporting.
                    </p>
                  </article>

                  <article className="surface">
                    <div className="surface-head">
                      <h3>Latest home history</h3>
                    </div>
                    {latestWarrantyForHome ? (
                      <div className="report-preview">
                        <div className="report-head">
                          <div>
                            <strong>{latestWarrantyForHome.address}</strong>
                            <span>{latestWarrantyForHome.homeownerName}</span>
                          </div>
                          <TonePill label={latestWarrantyForHome.status} />
                        </div>
                        <p>{latestWarrantyForHome.issueDescription}</p>
                        <small>
                          {computeWarrantyDaysOpen(latestWarrantyForHome)} active days •{" "}
                          {CURRENCY.format(
                            latestWarrantyForHome.costAmount +
                              latestWarrantyForHome.backchargeAmount +
                              latestWarrantyForHome.epoAmount,
                          )}{" "}
                          total exposure
                        </small>
                      </div>
                    ) : (
                      <div className="empty-state">
                        No warranty cases logged for this home yet.
                      </div>
                    )}
                  </article>

                  <article className="surface">
                    <div className="surface-head">
                      <h3>Open case list for address</h3>
                    </div>
                    {openWarrantyForHome.length ? (
                      <div className="mini-list">
                        {openWarrantyForHome.slice(0, 4).map((issue) => (
                          <div className="mini-row" key={issue.id}>
                            <div>
                              <strong>{issue.category || "Uncategorized"}</strong>
                              <p>{issue.issueDescription}</p>
                            </div>
                            <div className="mini-meta">
                              <TonePill label={issue.status} />
                              <small>{computeWarrantyDaysOpen(issue)} days</small>
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="empty-state">No open warranty cases for this address.</div>
                    )}
                  </article>
                </div>
              </div>
            </section>
          ) : null}

          {activeView === "reports" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="Reports"
                title="Home-level report previews and stakeholder routing."
                copy="Reports are generated from issue records, not separate manual narratives. QC walks group by address + walk date, while warranty digests group by home history and open/closed exposure."
              />

              <div className="card-grid card-grid-two">
                <article className="surface">
                  <div className="surface-head">
                    <h3>QC walk reports</h3>
                  </div>
                  <div className="report-list">
                    {qcReports.slice(0, 5).map((report) => (
                      <div className="report-card" key={report.id}>
                        <div className="report-head">
                          <div>
                            <strong>{report.address}</strong>
                            <span>
                              {formatDate(report.qcWalkDate)} • {report.floorPlan} • CM {report.cm}
                            </span>
                          </div>
                          <TonePill label={report.qcResult} />
                        </div>
                        <p>{report.summary}</p>
                        <div className="stat-inline-grid compact-grid">
                          <div>
                            <span>Issues</span>
                            <strong>{NUMBER.format(report.totalIssues)}</strong>
                          </div>
                          <div>
                            <span>Critical</span>
                            <strong>{NUMBER.format(report.criticalIssues)}</strong>
                          </div>
                          <div>
                            <span>Photos</span>
                            <strong>{NUMBER.format(report.photoCount)}</strong>
                          </div>
                        </div>
                        <div className="tag-cloud">
                          {report.categories.map((category) => (
                            <span className="tag" key={category}>
                              {category}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>Warranty home digests</h3>
                  </div>
                  <div className="report-list">
                    {warrantyDigests.slice(0, 5).map((digest) => (
                      <div className="report-card" key={digest.id}>
                        <div className="report-head">
                          <div>
                            <strong>{digest.address}</strong>
                            <span>
                              {digest.homeownerName} • {digest.floorPlan} • CM {digest.cm}
                            </span>
                          </div>
                          <TonePill label={digest.latestStatus} />
                        </div>
                        <p>{digest.summary}</p>
                        <div className="stat-inline-grid compact-grid">
                          <div>
                            <span>Open</span>
                            <strong>{NUMBER.format(digest.openCount)}</strong>
                          </div>
                          <div>
                            <span>Closed</span>
                            <strong>{NUMBER.format(digest.closedCount)}</strong>
                          </div>
                          <div>
                            <span>Exposure</span>
                            <strong>{CURRENCY.format(digest.totalCost)}</strong>
                          </div>
                        </div>
                        <div className="tag-cloud">
                          {digest.categories.map((category) => (
                            <span className="tag" key={category}>
                              {category}
                            </span>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </article>
              </div>

              <article className="surface">
                <div className="surface-head">
                  <h3>Notification queue</h3>
                </div>
                <div className="mini-list">
                  {notifications.map((notification) => (
                    <div className="mini-row" key={notification.id}>
                      <div>
                        <strong>{notification.subject}</strong>
                        <p>
                          {notification.recipient} • {notification.email} • {notification.region}
                        </p>
                      </div>
                      <div className="mini-meta">
                        <TonePill label={notification.state} />
                        <small>{formatDate(notification.createdAt)}</small>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            </section>
          ) : null}

          {activeView === "dashboard" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="Dashboard"
                title="Metrics aligned to the workbook, but cleaner to scan."
                copy="Month and year filters mirror the spreadsheet reference. The cards below summarize QC defects, warranty cycle performance, and cost exposure from the same issue-level record set."
                actions={
                  <div className="filter-toolbar">
                    <label className="filter-field">
                      <span>Month</span>
                      <select
                        onChange={(event) => setSelectedMonth(event.target.value)}
                        value={selectedMonth}
                      >
                        <option value="All months">All months</option>
                        {lookups.months.map((month) => (
                          <option key={month} value={month}>
                            {month}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="filter-field">
                      <span>Year</span>
                      <select
                        onChange={(event) => setSelectedYear(event.target.value)}
                        value={selectedYear}
                      >
                        <option value="All years">All years</option>
                        {lookups.years.map((year) => (
                          <option key={year} value={String(year)}>
                            {year}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                }
              />

              <div className="card-grid card-grid-three">
                <MetricCard
                  label="Total QC issues"
                  value={NUMBER.format(totalQcIssues)}
                  helper="Filtered by selected month and year"
                  tone="warning"
                />
                <MetricCard
                  label="Total homes"
                  value={NUMBER.format(uniqueQcHomes)}
                  helper="Unique QC homes in the filtered set"
                  tone="neutral"
                />
                <MetricCard
                  label="Avg defects / home"
                  value={avgDefectsPerHome.toFixed(1)}
                  helper="Workbook-compatible QC density metric"
                  tone="warning"
                />
                <MetricCard
                  label="First pass QC rate"
                  value={`${Math.round(firstPassRate * 100)}%`}
                  helper="Based on grouped QC walk reports"
                  tone={firstPassRate >= 0.5 ? "success" : "critical"}
                />
                <MetricCard
                  label="Warranty issues"
                  value={NUMBER.format(totalWarrantyIssues)}
                  helper="Cases filtered by the same month and year controls"
                  tone="critical"
                />
                <MetricCard
                  label="Avg warranty cycle"
                  value={`${avgWarrantyCycle.toFixed(0)} days`}
                  helper="Completed and denied cases with hold days excluded"
                  tone="neutral"
                />
              </div>

              <div className="card-grid card-grid-three">
                <BreakdownCard
                  emptyLabel="No QC data in the current filter."
                  entries={qcByCategory}
                  title="QC defects by category"
                />
                <BreakdownCard
                  emptyLabel="No QC trade counts in the current filter."
                  entries={qcByTrade}
                  title="QC defects by trade"
                />
                <BreakdownCard
                  emptyLabel="No warranty data in the current filter."
                  entries={warrantyByCategory}
                  title="Warranty by category"
                />
              </div>

              <div className="card-grid card-grid-three">
                <BreakdownCard
                  emptyLabel="No QC homes in the current filter."
                  entries={defectsByFloorPlan}
                  title="Defects per floor plan"
                />
                <BreakdownCard
                  emptyLabel="No QC counts by CM in the current filter."
                  entries={qcByCm}
                  title="QC counts by CM"
                />
                <BreakdownCard
                  emptyLabel="No open warranty cases in the current filter."
                  entries={openWarrantyByRegion}
                  title="Open warranty by region"
                />
              </div>

              <div className="card-grid card-grid-two">
                <article className="surface">
                  <div className="surface-head">
                    <h3>Warranty status mix</h3>
                  </div>
                  <div className="breakdown-list">
                    {warrantyByStatus.map((entry) => (
                      <div className="breakdown-row" key={entry.label}>
                        <span>{entry.label}</span>
                        <strong>{NUMBER.format(entry.value)}</strong>
                      </div>
                    ))}
                  </div>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>Cost summary</h3>
                  </div>
                  <div className="stat-inline-grid">
                    <div>
                      <span>Total cost</span>
                      <strong>{CURRENCY.format(totalCost)}</strong>
                    </div>
                    <div>
                      <span>Total backcharge</span>
                      <strong>{CURRENCY.format(totalBackcharge)}</strong>
                    </div>
                    <div>
                      <span>Total EPO</span>
                      <strong>{CURRENCY.format(totalEpo)}</strong>
                    </div>
                  </div>
                </article>
              </div>
            </section>
          ) : null}

          {activeView === "admin" ? (
            <section className="view-stack">
              <SectionHeading
                eyebrow="Admin"
                title="Controlled vocabulary, routing, and migration notes."
                copy="This screen is the operational bridge between the workbook reference and the deployable app. It keeps the dropdown lists, route matrix, reset controls, and migration decisions visible while the production backend grows."
              />

              <div className="card-grid card-grid-three">
                <article className="surface">
                  <div className="surface-head">
                    <h3>Shared lookups</h3>
                  </div>
                  <div className="tag-cloud">
                    {lookups.regions.map((region) => (
                      <span className="tag" key={region}>
                        {region}
                      </span>
                    ))}
                    {lookups.cms.map((cm) => (
                      <span className="tag" key={cm}>
                        {cm}
                      </span>
                    ))}
                  </div>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>QC vocabulary</h3>
                  </div>
                  <div className="tag-cloud">
                    {lookups.qcResults.map((result) => (
                      <span className="tag" key={result}>
                        {result}
                      </span>
                    ))}
                    {lookups.severity.map((severity) => (
                      <span className="tag" key={severity}>
                        {severity}
                      </span>
                    ))}
                  </div>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>Warranty vocabulary</h3>
                  </div>
                  <div className="tag-cloud">
                    {lookups.warrantyStatuses.map((status) => (
                      <span className="tag" key={status}>
                        {status}
                      </span>
                    ))}
                    {lookups.costTypes.map((costType) => (
                      <span className="tag" key={costType}>
                        {costType}
                      </span>
                    ))}
                  </div>
                </article>
              </div>

              <div className="card-grid card-grid-two">
                <article className="surface">
                  <div className="surface-head">
                    <h3>Migration watchlist</h3>
                  </div>
                  <ul className="note-list">
                    <li>`Waiting` is treated as a legacy status alias and normalizes to `Scheduled` in dashboard logic.</li>
                    <li>Imported category extensions currently observed: {legacyCategories.join(", ") || "none"}.</li>
                    <li>Trades are configured as editable lookup values, but seeded records preserve workbook vendor names for realistic routing and analytics.</li>
                    <li>Prototype file handling stores attachment labels only; production should move binary storage to object storage with compression.</li>
                  </ul>
                </article>

                <article className="surface">
                  <div className="surface-head">
                    <h3>Deployment controls</h3>
                    <TonePill label={backendStatus} />
                  </div>
                  <p className="surface-copy">
                    Use these controls to prove that the app is reading from the
                    backend and to reset the walkthrough data before tomorrow's
                    deployment demo.
                  </p>
                  <div className="actions-row">
                    <button
                      className="secondary-button"
                      disabled={pendingAction === "reload"}
                      onClick={() => void handleReloadState()}
                      type="button"
                    >
                      {pendingAction === "reload"
                        ? "Reloading..."
                        : "Reload backend state"}
                    </button>
                    <button
                      className="secondary-button"
                      disabled={pendingAction === "reset"}
                      onClick={() => void handleResetDemo()}
                      type="button"
                    >
                      {pendingAction === "reset" ? "Resetting..." : "Reset demo data"}
                    </button>
                  </div>
                  <ul className="note-list">
                    <li>The local API persists QC issues, warranty issues, and notification history to disk.</li>
                    <li>The frontend now reconnects to backend state on refresh instead of staying browser-only.</li>
                    <li>Next production-ready items after tomorrow: authentication, PDF exports, and real file storage.</li>
                  </ul>
                </article>
              </div>
            </section>
          ) : null}
        </main>
      </div>
    </div>
  );
}

export default App;
