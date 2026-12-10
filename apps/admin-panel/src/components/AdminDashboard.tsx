"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { io, type Socket } from "socket.io-client";
import {
  computeEmergencyAnalytics,
  DEFAULT_SETTINGS,
  SIREN_PRESETS,
  SOCKET_EVENTS,
  type AmbulanceUnit,
  type EmergencyIncident,
  type EmergencySeverity,
  type ServerStateSnapshot,
  type SirenPresetId,
  type SystemSettings,
} from "@ambulance/shared";
import { LiveOlaMap } from "./LiveOlaMap";
import { startSirenPreview } from "../lib/sirenPreview";

const ENV_SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL;

function resolveServerUrl(): string {
  if (ENV_SERVER_URL) return ENV_SERVER_URL;
  if (typeof window !== "undefined" && window.location?.hostname) {
    if (!window.location.port) {
      return window.location.origin;
    }
    return `${window.location.protocol}//${window.location.hostname}:4000`;
  }
  return "https://ambulance.redignex.in";
}

const HOSPITAL_PRESETS = [
  { name: "City Trauma Center", lat: 12.9794, lng: 77.6042 },
  { name: "St. Martha's Hospital", lat: 12.9682, lng: 77.5882 },
  { name: "Manipal Hospital", lat: 12.9592, lng: 77.6484 },
];

function formatDuration(seconds: number | null): string {
  if (seconds === null) return "—";
  if (seconds < 60) return `${seconds}s`;
  const mins = Math.floor(seconds / 60);
  const rem = seconds % 60;
  return `${mins}m ${rem}s`;
}

export function AdminDashboard() {
  const socketRef = useRef<Socket | null>(null);
  const [serverUrl, setServerUrl] = useState(
    ENV_SERVER_URL ?? "http://localhost:4000"
  );
  const [connected, setConnected] = useState(false);
  const [connectionError, setConnectionError] = useState("");
  const [snapshot, setSnapshot] = useState<ServerStateSnapshot>({
    emergencies: [],
    ambulances: [],
    dispatches: [],
    settings: DEFAULT_SETTINGS,
    publicListenersCount: 0,
    publicListeners: [],
    serverTime: "",
  });
  const [focusedEmergencyId, setFocusedEmergencyId] = useState<string | null>(
    null
  );

  // Settings form
  const [radiusInput, setRadiusInput] = useState(
    String(DEFAULT_SETTINGS.alertRadiusMeters)
  );
  const [criticalRadiusInput, setCriticalRadiusInput] = useState(
    String(DEFAULT_SETTINGS.criticalRadiusMeters)
  );
  const [timeoutInput, setTimeoutInput] = useState(
    String(DEFAULT_SETTINGS.staleTimeoutSeconds)
  );
  const [olaApiKeyInput, setOlaApiKeyInput] = useState("");
  const [olaClientIdInput, setOlaClientIdInput] = useState("");
  const [olaClientSecretInput, setOlaClientSecretInput] = useState("");
  const [sirenPresetInput, setSirenPresetInput] = useState<SirenPresetId>(
    DEFAULT_SETTINGS.sirenPreset ?? "hilo"
  );
  const [previewingSiren, setPreviewingSiren] = useState(false);
  const [sirenUploading, setSirenUploading] = useState(false);
  const [sirenStatusMsg, setSirenStatusMsg] = useState("");
  const previewStopRef = useRef<(() => void) | null>(null);
  const [settingsSavedMsg, setSettingsSavedMsg] = useState("");

  // Add ambulance form
  const [newUnitVehicle, setNewUnitVehicle] = useState("");
  const [newUnitDriver, setNewUnitDriver] = useState("");
  const [newUnitPhone, setNewUnitPhone] = useState("");
  const [newUnitPin, setNewUnitPin] = useState("");
  const [actionStatus, setActionStatus] = useState("");

  // Dispatch composer form
  const [dispatchUnitId, setDispatchUnitId] = useState("amb-108");
  const [dispatchSeverity, setDispatchSeverity] =
    useState<EmergencySeverity>("critical");
  const [dispatchPickupRoad, setDispatchPickupRoad] = useState("MG Road Junction");
  const [dispatchDestination, setDispatchDestination] = useState(
    HOSPITAL_PRESETS[0].name
  );
  const [dispatchPatientNotes, setDispatchPatientNotes] = useState("");

  // Log filters
  const [logStatusFilter, setLogStatusFilter] = useState<
    "all" | "resolved" | "cancelled"
  >("all");
  const [logSeverityFilter, setLogSeverityFilter] = useState<
    "all" | EmergencySeverity
  >("all");
  const [logSearch, setLogSearch] = useState("");

  useEffect(() => {
    let active = true;
    const resolvedUrl = resolveServerUrl();
    setServerUrl(resolvedUrl);

    fetch(`${resolvedUrl}/api/state`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: ServerStateSnapshot | null) => {
        if (!active || !data) return;
        setSnapshot(data);
        setRadiusInput(String(data.settings.alertRadiusMeters));
        setCriticalRadiusInput(String(data.settings.criticalRadiusMeters));
        setTimeoutInput(String(data.settings.staleTimeoutSeconds));
        setOlaApiKeyInput(data.settings.olaMapsApiKey ?? "");
        setOlaClientIdInput(data.settings.olaMapsClientId ?? "");
        setSirenPresetInput(data.settings.sirenPreset ?? "hilo");
        if (data.ambulances[0]?.id) {
          setDispatchUnitId(data.ambulances[0].id);
        }
      })
      .catch(() => {});

    const socket = io(resolvedUrl, {
      transports: ["websocket", "polling"],
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      setConnected(true);
      setConnectionError("");
    });
    socket.on("disconnect", () => setConnected(false));
    socket.on("connect_error", (err) => {
      setConnected(false);
      setConnectionError(err.message || "Unable to reach server");
    });
    socket.on(SOCKET_EVENTS.STATE_SYNC, (next: ServerStateSnapshot) => {
      setSnapshot(next);
    });

    return () => {
      active = false;
      previewStopRef.current?.();
      previewStopRef.current = null;
      socket.disconnect();
    };
  }, []);

  const analytics = useMemo(
    () => computeEmergencyAnalytics(snapshot.emergencies),
    [snapshot.emergencies]
  );

  const activeEmergencies = useMemo(
    () => snapshot.emergencies.filter((e) => e.status === "active"),
    [snapshot.emergencies]
  );

  const filteredHistory = useMemo(() => {
    const query = logSearch.trim().toLowerCase();
    return snapshot.emergencies
      .filter((e) => e.status !== "active")
      .filter((e) =>
        logStatusFilter === "all" ? true : e.status === logStatusFilter
      )
      .filter((e) =>
        logSeverityFilter === "all" ? true : e.severity === logSeverityFilter
      )
      .filter((e) => {
        if (!query) return true;
        return [
          e.vehicleNumber,
          e.driverName,
          e.roadName,
          e.destination,
          e.patientSummary,
        ]
          .filter(Boolean)
          .some((field) => field!.toLowerCase().includes(query));
      })
      .slice(0, 20);
  }, [logSearch, logSeverityFilter, logStatusFilter, snapshot.emergencies]);

  const handleResolve = async (
    emergencyId: string,
    status: "resolved" | "cancelled" = "resolved"
  ) => {
    socketRef.current?.emit(SOCKET_EVENTS.ADMIN_RESOLVE_EMERGENCY, {
      emergencyId,
      status,
    });
  };

  const handleCreateDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchUnitId || !dispatchDestination.trim()) return;
    const hospital = HOSPITAL_PRESETS.find(
      (h) => h.name === dispatchDestination.trim()
    );

    const res = await fetch(`${serverUrl}/api/dispatches`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ambulanceId: dispatchUnitId,
        severity: dispatchSeverity,
        pickupRoad: dispatchPickupRoad.trim() || undefined,
        pickupLocation: { lat: 12.9716, lng: 77.5946 },
        destination: dispatchDestination.trim(),
        destinationLocation: hospital
          ? { lat: hospital.lat, lng: hospital.lng }
          : undefined,
        patientSummary: dispatchPatientNotes.trim() || undefined,
      }),
    });
    if (res.ok) {
      setDispatchPatientNotes("");
      setActionStatus("Dispatch request sent to driver app");
      setTimeout(() => setActionStatus(""), 3000);
    }
  };

  const handleCancelDispatch = async (dispatchId: string) => {
    await fetch(`${serverUrl}/api/dispatches/${dispatchId}/cancel`, {
      method: "POST",
    });
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Partial<SystemSettings> = {
      alertRadiusMeters: Number(radiusInput),
      criticalRadiusMeters: Number(criticalRadiusInput),
      staleTimeoutSeconds: Number(timeoutInput),
      sirenPreset: sirenPresetInput,
      olaMapsApiKey: olaApiKeyInput.trim(),
      olaMapsClientId: olaClientIdInput.trim(),
      olaMapsClientSecret: olaClientSecretInput.trim() || undefined,
    };
    const res = await fetch(`${serverUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (res.ok) {
      setSettingsSavedMsg("Settings saved and sent to mobile apps");
      setTimeout(() => setSettingsSavedMsg(""), 3000);
    }
  };

  const handleToggleSirenPreview = () => {
    if (previewingSiren) {
      previewStopRef.current?.();
      previewStopRef.current = null;
      setPreviewingSiren(false);
      return;
    }
    const customPath = snapshot.settings.customSirenUrl;
    const customFullUrl = customPath
      ? customPath.startsWith("http")
        ? customPath
        : `${serverUrl}${customPath}`
      : undefined;
    previewStopRef.current = startSirenPreview(sirenPresetInput, customFullUrl);
    setPreviewingSiren(true);
  };

  const handleApplySirenPreset = async (nextPreset: SirenPresetId) => {
    setSirenPresetInput(nextPreset);
    if (previewingSiren) {
      previewStopRef.current?.();
      previewStopRef.current = null;
      setPreviewingSiren(false);
    }
    const res = await fetch(`${serverUrl}/api/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sirenPreset: nextPreset }),
    });
    if (res.ok) {
      setSirenStatusMsg("Active siren sound updated on all Public Apps.");
      setTimeout(() => setSirenStatusMsg(""), 3000);
    }
  };

  const handleUploadCustomSiren = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    const MAX_BYTES = 5 * 1024 * 1024;
    if (file.size > MAX_BYTES) {
      setSirenStatusMsg("Audio file must be 5 MB or smaller.");
      return;
    }

    setSirenUploading(true);
    setSirenStatusMsg("");
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Could not read file"));
        reader.readAsDataURL(file);
      });

      const res = await fetch(`${serverUrl}/api/siren/upload`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fileName: file.name,
          mimeType: file.type || "audio/mpeg",
          dataBase64: dataUrl,
        }),
      });

      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        setSirenStatusMsg(
          err.error || `Upload failed (${res.status}). Try a smaller audio file.`
        );
        return;
      }

      setSirenPresetInput("custom");
      setSirenStatusMsg(
        `Uploaded "${file.name}" and activated on all Public Apps.`
      );
      setTimeout(() => setSirenStatusMsg(""), 4000);
    } catch {
      setSirenStatusMsg("Upload failed. Check connection to server.");
    } finally {
      setSirenUploading(false);
    }
  };

  const handleRemoveCustomSiren = async () => {
    const res = await fetch(`${serverUrl}/api/siren/custom`, {
      method: "DELETE",
    });
    if (res.ok) {
      setSirenPresetInput("hilo");
      setSirenStatusMsg("Custom siren removed. Switched back to Hi-Lo.");
      setTimeout(() => setSirenStatusMsg(""), 3000);
    }
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUnitVehicle.trim() || !newUnitDriver.trim()) return;
    const id = `amb-${Date.now().toString().slice(-5)}`;
    const unit: AmbulanceUnit & { pin?: string } = {
      id,
      vehicleNumber: newUnitVehicle.trim().toUpperCase(),
      driverName: newUnitDriver.trim(),
      phone: newUnitPhone.trim() || undefined,
      status: "available",
      pin: newUnitPin.trim() || "0000",
    };
    const res = await fetch(`${serverUrl}/api/ambulances`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(unit),
    });
    if (res.ok) {
      setNewUnitVehicle("");
      setNewUnitDriver("");
      setNewUnitPhone("");
      setNewUnitPin("");
      setActionStatus(`Added ${unit.vehicleNumber} (PIN ${unit.pin})`);
      setTimeout(() => setActionStatus(""), 3000);
    }
  };

  const handleTriggerDemoEmergency = async () => {
    const unit = snapshot.ambulances[0] ?? {
      id: "amb-108",
      vehicleNumber: "KA-01-AMB-108",
      driverName: "Ravi Kumar",
    };
    const demoCorridor = [
      { lat: 12.9716, lng: 77.5946, roadName: "MG Road Junction" },
      { lat: 12.9735, lng: 77.5965, roadName: "MG Road Eastbound" },
      { lat: 12.9754, lng: 77.5991, roadName: "Brigade Road Crossing" },
      { lat: 12.9776, lng: 77.6015, roadName: "Trinity Circle" },
      { lat: 12.9794, lng: 77.6042, roadName: "City Trauma Center Gate" },
    ];
    const res = await fetch(`${serverUrl}/api/emergencies/start`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ambulanceId: unit.id,
        vehicleNumber: unit.vehicleNumber,
        driverName: unit.driverName,
        severity: "critical",
        destination: "City Trauma Center",
        destinationLocation: { lat: 12.9794, lng: 77.6042 },
        roadName: "MG Road Corridor",
        patientSummary: "Test emergency from Admin Panel",
        plannedRoute: demoCorridor,
        location: {
          lat: 12.9735,
          lng: 77.5965,
          speedKmh: 58,
          heading: 45,
        },
      }),
    });
    if (res.ok) {
      setActionStatus(`Started test emergency for ${unit.vehicleNumber}`);
      setTimeout(() => setActionStatus(""), 3000);
    }
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 space-y-5">
      {/* Header */}
      <header className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-900">
            Ambulance Emergency Admin Panel
          </h1>
          <p className="text-xs text-slate-500">
            Server: <span className="font-mono text-slate-700">{serverUrl}</span>
          </p>
          {connectionError && !connected ? (
            <p className="text-xs text-red-600 mt-0.5">
              Connection error: {connectionError}
            </p>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              connected
                ? "bg-emerald-100 text-emerald-800"
                : "bg-amber-100 text-amber-800"
            }`}
          >
            {connected ? "Connected" : "Connecting..."}
          </span>

          <button
            type="button"
            onClick={handleTriggerDemoEmergency}
            className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
          >
            Trigger Test Emergency
          </button>
        </div>
      </header>

      {actionStatus && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-800">
          {actionStatus}
        </div>
      )}

      {/* Simple Metrics Row */}
      <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Active Emergencies</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {activeEmergencies.length}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Avg Duration</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {formatDuration(analytics.averageDurationSeconds)}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Total Logged</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {analytics.totalIncidents}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Ambulance Fleet</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {snapshot.ambulances.length}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs text-slate-500">Public Listeners</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">
            {snapshot.publicListenersCount}
          </p>
        </div>
      </section>

      {/* Main Layout */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-5">
        <div className="lg:col-span-3 space-y-5">
          <LiveOlaMap
            emergencies={snapshot.emergencies}
            publicListeners={snapshot.publicListeners ?? []}
            settings={snapshot.settings}
            serverUrl={serverUrl}
            focusedEmergencyId={focusedEmergencyId}
          />

          {/* Emergency History Log */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Emergency History
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  placeholder="Search vehicle, road..."
                  value={logSearch}
                  onChange={(e) => setLogSearch(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-900"
                />
                <select
                  value={logSeverityFilter}
                  onChange={(e) =>
                    setLogSeverityFilter(
                      e.target.value as "all" | EmergencySeverity
                    )
                  }
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                >
                  <option value="all">All Severities</option>
                  <option value="critical">Critical</option>
                  <option value="urgent">Urgent</option>
                  <option value="moderate">Moderate</option>
                </select>
                <select
                  value={logStatusFilter}
                  onChange={(e) =>
                    setLogStatusFilter(
                      e.target.value as "all" | "resolved" | "cancelled"
                    )
                  }
                  className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900"
                >
                  <option value="all">All Status</option>
                  <option value="resolved">Resolved</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </div>
            </div>

            {filteredHistory.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                No completed emergencies found.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3">Vehicle</th>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Road / Destination</th>
                      <th className="py-2 pr-3">Duration</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2">Time</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {filteredHistory.map((em: EmergencyIncident) => {
                      const dur =
                        em.endedAt && em.startedAt
                          ? Math.max(
                              0,
                              Math.round(
                                (Date.parse(em.endedAt) -
                                  Date.parse(em.startedAt)) /
                                  1000
                              )
                            )
                          : null;
                      return (
                        <tr key={em.id}>
                          <td className="py-2 pr-3 font-mono font-semibold text-slate-900">
                            {em.vehicleNumber}
                          </td>
                          <td className="py-2 pr-3 uppercase">{em.severity}</td>
                          <td className="py-2 pr-3">
                            {em.roadName || em.destination || "—"}
                          </td>
                          <td className="py-2 pr-3">{formatDuration(dur)}</td>
                          <td className="py-2 pr-3 uppercase">{em.status}</td>
                          <td className="py-2 text-slate-500">
                            {new Date(em.startedAt).toLocaleTimeString()}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>

        <div className="lg:col-span-2 space-y-5">
          {/* Active Emergencies */}
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <h2 className="mb-3 text-sm font-semibold text-slate-900">
              Active Emergencies ({activeEmergencies.length})
            </h2>
            {activeEmergencies.length === 0 ? (
              <p className="rounded-md border border-dashed border-slate-200 p-4 text-center text-xs text-slate-500">
                No active emergencies right now.
              </p>
            ) : (
              <div className="space-y-3">
                {activeEmergencies.map((em) => (
                  <div
                    key={em.id}
                    onClick={() => setFocusedEmergencyId(em.id)}
                    className={`rounded-lg border p-3 space-y-1.5 cursor-pointer ${
                      focusedEmergencyId === em.id
                        ? "border-red-500 bg-red-50"
                        : "border-red-200 bg-red-50/50"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <span className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">
                          {em.severity}
                        </span>
                        <span className="ml-2 font-mono text-sm font-bold text-slate-900">
                          {em.vehicleNumber}
                        </span>
                        <p className="mt-1 text-xs text-slate-700">
                          Driver: {em.driverName}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          handleResolve(em.id, "resolved");
                        }}
                        className="rounded-md border border-emerald-600 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 cursor-pointer"
                      >
                        Resolve
                      </button>
                    </div>

                    <div className="text-xs text-slate-600">
                      {em.roadName && <p>Road: {em.roadName}</p>}
                      {em.destination && <p>Destination: {em.destination}</p>}
                      {em.patientSummary && <p>Patient: {em.patientSummary}</p>}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Dispatch Ambulance */}
          <form
            onSubmit={handleCreateDispatch}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Dispatch Ambulance
            </h2>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs">
                <span className="text-slate-600">Unit</span>
                <select
                  value={dispatchUnitId}
                  onChange={(e) => setDispatchUnitId(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  {snapshot.ambulances.map((amb) => (
                    <option key={amb.id} value={amb.id}>
                      {amb.vehicleNumber}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block text-xs">
                <span className="text-slate-600">Severity</span>
                <select
                  value={dispatchSeverity}
                  onChange={(e) =>
                    setDispatchSeverity(e.target.value as EmergencySeverity)
                  }
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                >
                  <option value="critical">CRITICAL</option>
                  <option value="urgent">URGENT</option>
                  <option value="moderate">MODERATE</option>
                </select>
              </label>
            </div>

            <label className="block text-xs">
              <span className="text-slate-600">Pickup Road</span>
              <input
                type="text"
                value={dispatchPickupRoad}
                onChange={(e) => setDispatchPickupRoad(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </label>

            <label className="block text-xs">
              <span className="text-slate-600">Destination Hospital</span>
              <select
                value={dispatchDestination}
                onChange={(e) => setDispatchDestination(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              >
                {HOSPITAL_PRESETS.map((h) => (
                  <option key={h.name} value={h.name}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-xs">
              <span className="text-slate-600">Patient Notes</span>
              <input
                type="text"
                placeholder="Optional triage details"
                value={dispatchPatientNotes}
                onChange={(e) => setDispatchPatientNotes(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </label>

            <button
              type="submit"
              className="w-full rounded-md bg-red-600 px-3 py-2 text-xs font-semibold text-white hover:bg-red-700 cursor-pointer"
            >
              Send Dispatch
            </button>

            {snapshot.dispatches.length > 0 && (
              <div className="pt-2 border-t border-slate-200 space-y-1.5">
                <p className="text-xs font-semibold text-slate-600">
                  Recent Dispatches
                </p>
                {snapshot.dispatches.slice(0, 4).map((dsp) => (
                  <div
                    key={dsp.id}
                    className="flex items-center justify-between rounded-md bg-slate-50 px-2.5 py-1.5 text-xs border border-slate-200"
                  >
                    <span className="text-slate-800">
                      <strong className="font-mono">{dsp.vehicleNumber}</strong> →{" "}
                      {dsp.destination}
                    </span>
                    <div className="flex items-center gap-2">
                      <span className="uppercase text-[11px] font-semibold text-slate-600">
                        {dsp.status}
                      </span>
                      {dsp.status === "pending" && (
                        <button
                          type="button"
                          onClick={() => handleCancelDispatch(dsp.id)}
                          className="text-red-600 hover:underline cursor-pointer"
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </form>

          {/* Alert & Map Settings */}
          <form
            onSubmit={handleSaveSettings}
            className="rounded-lg border border-slate-200 bg-white p-4 space-y-3"
          >
            <h2 className="text-sm font-semibold text-slate-900">
              Map & Public Alert Settings
            </h2>

            <label className="block text-xs">
              <span className="text-slate-600">Ola Maps API Key</span>
              <input
                type="password"
                placeholder="Paste Ola Maps API key"
                value={olaApiKeyInput}
                onChange={(e) => setOlaApiKeyInput(e.target.value)}
                className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block text-xs">
                <span className="text-slate-600">Or Client ID (OAuth)</span>
                <input
                  type="text"
                  placeholder="Optional Client ID"
                  value={olaClientIdInput}
                  onChange={(e) => setOlaClientIdInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-600">Client Secret</span>
                <input
                  type="password"
                  placeholder={
                    snapshot.settings.hasOlaClientSecret
                      ? "Saved (leave blank to keep)"
                      : "Optional Client Secret"
                  }
                  value={olaClientSecretInput}
                  onChange={(e) => setOlaClientSecretInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <label className="block text-xs">
                <span className="text-slate-600">Urgent (m)</span>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={radiusInput}
                  onChange={(e) => setRadiusInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-600">Critical (m)</span>
                <input
                  type="number"
                  min={100}
                  step={100}
                  value={criticalRadiusInput}
                  onChange={(e) => setCriticalRadiusInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>

              <label className="block text-xs">
                <span className="text-slate-600">Timeout (s)</span>
                <input
                  type="number"
                  min={15}
                  step={15}
                  value={timeoutInput}
                  onChange={(e) => setTimeoutInput(e.target.value)}
                  className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-xs text-slate-900"
                />
              </label>
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-800">
                    Public App Siren Sound
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Active:{" "}
                    <span className="font-medium text-slate-700">
                      {snapshot.settings.sirenPreset === "custom"
                        ? snapshot.settings.customSirenName || "Custom Audio"
                        : SIREN_PRESETS.find(
                            (p) =>
                              p.id ===
                              (snapshot.settings.sirenPreset ?? "hilo")
                          )?.label ?? "Hi-Lo"}
                    </span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleToggleSirenPreview}
                  className={`rounded-md border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                    previewingSiren
                      ? "border-red-300 bg-red-50 text-red-700"
                      : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100"
                  }`}
                >
                  {previewingSiren ? "Stop Preview" : "Preview Sound"}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <select
                  value={sirenPresetInput}
                  onChange={(e) =>
                    void handleApplySirenPreset(e.target.value as SirenPresetId)
                  }
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                >
                  {SIREN_PRESETS.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.label}
                    </option>
                  ))}
                  {snapshot.settings.customSirenUrl ? (
                    <option value="custom">
                      Custom:{" "}
                      {snapshot.settings.customSirenName || "Uploaded Audio"}
                    </option>
                  ) : null}
                </select>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <label className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer">
                  <span>
                    {sirenUploading
                      ? "Uploading..."
                      : "Upload Custom (.mp3 / .wav)"}
                  </span>
                  <input
                    type="file"
                    accept="audio/*"
                    disabled={sirenUploading}
                    onChange={(e) => void handleUploadCustomSiren(e)}
                    className="hidden"
                  />
                </label>

                {snapshot.settings.customSirenUrl ? (
                  <button
                    type="button"
                    onClick={() => void handleRemoveCustomSiren()}
                    className="text-[11px] font-medium text-red-600 hover:text-red-700 cursor-pointer"
                  >
                    Remove Custom
                  </button>
                ) : null}
              </div>

              {sirenStatusMsg ? (
                <p className="text-[11px] font-medium text-emerald-700">
                  {sirenStatusMsg}
                </p>
              ) : null}
            </div>

            <button
              type="submit"
              className="w-full rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Save Settings
            </button>
            {settingsSavedMsg && (
              <p className="text-xs text-emerald-700">{settingsSavedMsg}</p>
            )}
          </form>

          {/* Fleet Management */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-slate-900">
                Ambulance Fleet
              </h2>
              <span className="text-[11px] text-slate-500">
                Demo PINs: 1108 / 1112 / 2204
              </span>
            </div>

            <div className="space-y-2">
              {snapshot.ambulances.map((unit) => (
                <div
                  key={unit.id}
                  className="flex items-center justify-between rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs"
                >
                  <div>
                    <p className="font-mono font-semibold text-slate-900">
                      {unit.vehicleNumber}
                    </p>
                    <p className="text-slate-600">{unit.driverName}</p>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      unit.status === "on_emergency"
                        ? "bg-red-100 text-red-700"
                        : "bg-emerald-100 text-emerald-700"
                    }`}
                  >
                    {unit.status.replace("_", " ")}
                  </span>
                </div>
              ))}
            </div>

            <form
              onSubmit={handleAddUnit}
              className="pt-2 border-t border-slate-200 space-y-2"
            >
              <p className="text-xs font-semibold text-slate-700">
                Add Ambulance Unit
              </p>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  placeholder="Vehicle No"
                  value={newUnitVehicle}
                  onChange={(e) => setNewUnitVehicle(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <input
                  type="text"
                  placeholder="Driver Name"
                  value={newUnitDriver}
                  onChange={(e) => setNewUnitDriver(e.target.value)}
                  className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  placeholder="Phone (optional)"
                  value={newUnitPhone}
                  onChange={(e) => setNewUnitPhone(e.target.value)}
                  className="flex-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <input
                  type="text"
                  placeholder="PIN"
                  maxLength={6}
                  value={newUnitPin}
                  onChange={(e) => setNewUnitPin(e.target.value)}
                  className="w-20 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900"
                />
                <button
                  type="submit"
                  className="rounded-md bg-slate-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-900 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </form>
          </div>
        </div>
      </section>
    </div>
  );
}
