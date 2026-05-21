import { createServer } from "node:http";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { recipientRules, seedQcIssues, seedWarrantyIssues } from "./seed-data.mjs";

const HOST = process.env.HOST ?? "0.0.0.0";
const PORT = Number.parseInt(process.env.PORT ?? "4174", 10);
const MAX_NOTIFICATIONS = 20;

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const appRoot = path.resolve(__dirname, "..");
const dataDir = process.env.DATA_DIR
  ? path.resolve(process.env.DATA_DIR)
  : path.join(__dirname, "data");
const storePath = path.join(dataDir, "app-state.json");
const distDir = path.join(appRoot, "dist");
const contentTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

const shortDateFormatter = new Intl.DateTimeFormat("en-US", {
  month: "long",
  timeZone: "UTC",
});

const createId = (prefix) =>
  `${prefix}-${Math.random().toString(36).slice(2, 9)}`;

const monthName = (value) => shortDateFormatter.format(new Date(`${value}T12:00:00Z`));

const yearNumber = (value) => new Date(`${value}T12:00:00Z`).getUTCFullYear();

const buildQcNotifications = (issue) => {
  const routedRecipients = recipientRules.filter(
    (rule) =>
      (rule.module === "QC" || rule.module === "Shared") &&
      rule.regions.includes(issue.region),
  );
  const cmEmail = `${issue.cm.toLowerCase().replace(/\s+/g, ".")}@ecfl.local`;

  return [
    ...routedRecipients.map((rule) => ({
      id: createId("notify"),
      module: "QC",
      recipient: rule.label,
      email: rule.email,
      subject: `${issue.address} • ${issue.category} • ${issue.qcResult}`,
      createdAt: issue.qcWalkDate,
      region: issue.region,
      cm: issue.cm,
      state: "Queued",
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

const buildWarrantyNotifications = (issue) => {
  const routedRecipients = recipientRules.filter(
    (rule) =>
      (rule.module === "Warranty" || rule.module === "Shared") &&
      rule.regions.includes(issue.region),
  );
  const cmEmail = `${issue.cm.toLowerCase().replace(/\s+/g, ".")}@ecfl.local`;

  return [
    ...routedRecipients.map((rule) => ({
      id: createId("notify"),
      module: "Warranty",
      recipient: rule.label,
      email: rule.email,
      subject: `${issue.address} • ${issue.claimType} • ${issue.status}`,
      createdAt: issue.dateReported,
      region: issue.region,
      cm: issue.cm,
      state: "Queued",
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

const createInitialState = () => ({
  qcIssues: seedQcIssues,
  warrantyIssues: seedWarrantyIssues,
  notifications: buildSeedNotificationFeed(),
  updatedAt: new Date().toISOString(),
});

const json = (response, statusCode, payload) => {
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  response.end(JSON.stringify(payload));
};

const parseBody = async (request) => {
  const chunks = [];

  for await (const chunk of request) {
    chunks.push(chunk);
  }

  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
};

const ensureStore = async () => {
  await mkdir(dataDir, { recursive: true });

  try {
    const raw = await readFile(storePath, "utf8");
    return JSON.parse(raw);
  } catch (error) {
    const initialState = createInitialState();
    await writeFile(storePath, JSON.stringify(initialState, null, 2));
    return initialState;
  }
};

const saveStore = async (state) => {
  const nextState = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  await writeFile(storePath, JSON.stringify(nextState, null, 2));
  return nextState;
};

const sendFile = async (filePath, response) => {
  const payload = await readFile(filePath);
  const extension = path.extname(filePath).toLowerCase();
  response.writeHead(200, {
    "Content-Type": contentTypes[extension] ?? "application/octet-stream",
  });
  response.end(payload);
};

const tryServeStatic = async (pathname, response) => {
  const requestedPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
  const resolvedPath = path.resolve(distDir, requestedPath);

  if (!resolvedPath.startsWith(distDir)) {
    response.writeHead(403);
    response.end("Forbidden");
    return true;
  }

  try {
    await sendFile(resolvedPath, response);
    return true;
  } catch (error) {
    if (path.extname(requestedPath)) {
      return false;
    }

    try {
      await sendFile(path.join(distDir, "index.html"), response);
      return true;
    } catch {
      return false;
    }
  }
};

const sanitizeString = (value) => String(value ?? "").trim();

const sanitizeAttachmentList = (value) =>
  Array.isArray(value)
    ? value.map((item) => sanitizeString(item)).filter(Boolean)
    : [];

const createQcIssue = (payload) => ({
  id: createId("qc"),
  address: sanitizeString(payload.address),
  region: sanitizeString(payload.region),
  floorPlan: sanitizeString(payload.floorPlan),
  cm: sanitizeString(payload.cm),
  qcWalkDate: sanitizeString(payload.qcWalkDate),
  inspectionMonth: monthName(payload.qcWalkDate),
  year: yearNumber(payload.qcWalkDate),
  qcResult: sanitizeString(payload.qcResult),
  category: sanitizeString(payload.category),
  issueDescription: sanitizeString(payload.issueDescription),
  trade: sanitizeString(payload.trade),
  severity: sanitizeString(payload.severity),
  deferredToNho: sanitizeString(payload.deferredToNho) || "No",
  completedBeforeClosing: sanitizeString(payload.completedBeforeClosing) || "No",
  dateCompleted: sanitizeString(payload.dateCompleted) || undefined,
  notes: sanitizeString(payload.notes),
  photoLabels: sanitizeAttachmentList(payload.photoLabels),
});

const createWarrantyIssue = (payload) => ({
  id: createId("warranty"),
  address: sanitizeString(payload.address),
  region: sanitizeString(payload.region),
  floorPlan: sanitizeString(payload.floorPlan),
  cm: sanitizeString(payload.cm),
  homeownerName: sanitizeString(payload.homeownerName),
  homeClosedDate: sanitizeString(payload.homeClosedDate),
  dateReported: sanitizeString(payload.dateReported),
  month: monthName(payload.dateReported),
  year: yearNumber(payload.dateReported),
  claimType: sanitizeString(payload.claimType),
  category: sanitizeString(payload.category),
  issueDescription: sanitizeString(payload.issueDescription),
  tradeResponsible: sanitizeString(payload.tradeResponsible),
  status: sanitizeString(payload.status),
  scheduleNotes: sanitizeString(payload.scheduleNotes),
  completedDate: sanitizeString(payload.completedDate) || undefined,
  holdDays: Number.parseInt(payload.holdDays, 10) || 0,
  costType: sanitizeString(payload.costType),
  costAmount: Number.parseFloat(payload.costAmount) || 0,
  backchargeAmount: Number.parseFloat(payload.backchargeAmount) || 0,
  epoAmount: Number.parseFloat(payload.epoAmount) || 0,
  resolution: sanitizeString(payload.resolution),
  detailedNotes: sanitizeString(payload.detailedNotes),
  attachmentLabels: sanitizeAttachmentList(payload.attachmentLabels),
});

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://${HOST}:${PORT}`);

  if (request.method === "OPTIONS") {
    json(response, 204, {});
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/health") {
    json(response, 200, { ok: true, host: HOST, port: PORT });
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/state") {
    const state = await ensureStore();
    json(response, 200, state);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/qc-issues") {
    const payload = await parseBody(request);
    const nextIssue = createQcIssue(payload);

    if (!nextIssue.address || !nextIssue.qcWalkDate || !nextIssue.issueDescription) {
      json(response, 400, { error: "QC issue is missing required fields." });
      return;
    }

    const state = await ensureStore();
    const nextState = await saveStore({
      ...state,
      qcIssues: [nextIssue, ...state.qcIssues],
      notifications: [...buildQcNotifications(nextIssue), ...state.notifications].slice(
        0,
        MAX_NOTIFICATIONS,
      ),
    });
    json(response, 201, { issue: nextIssue, state: nextState });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/warranty-issues") {
    const payload = await parseBody(request);
    const nextIssue = createWarrantyIssue(payload);

    if (
      !nextIssue.address ||
      !nextIssue.dateReported ||
      !nextIssue.homeownerName ||
      !nextIssue.issueDescription
    ) {
      json(response, 400, { error: "Warranty issue is missing required fields." });
      return;
    }

    const state = await ensureStore();
    const nextState = await saveStore({
      ...state,
      warrantyIssues: [nextIssue, ...state.warrantyIssues],
      notifications: [
        ...buildWarrantyNotifications(nextIssue),
        ...state.notifications,
      ].slice(0, MAX_NOTIFICATIONS),
    });
    json(response, 201, { issue: nextIssue, state: nextState });
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/reset") {
    const nextState = await saveStore(createInitialState());
    json(response, 200, { state: nextState });
    return;
  }

  if (request.method === "GET") {
    const served = await tryServeStatic(url.pathname, response);
    if (served) {
      return;
    }
  }

  json(response, 404, { error: "Not found" });
});

server.listen(PORT, HOST, () => {
  console.log(`ECFL API ready on http://${HOST}:${PORT}`);
  console.log(`Static frontend will be served from ${distDir} after \`npm run build\`.`);
  console.log(`Persistent runtime data directory: ${dataDir}`);
});
