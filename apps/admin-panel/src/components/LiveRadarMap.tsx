"use client";

import React from "react";
import {
  type EmergencyIncident,
  type SystemSettings,
  getEffectiveAlertRadius,
} from "@ambulance/shared";

interface LiveRadarMapProps {
  emergencies: EmergencyIncident[];
  settings: SystemSettings;
}

export function LiveRadarMap({ emergencies, settings }: LiveRadarMapProps) {
  const active = emergencies.filter((e) => e.status === "active");

  // Center radar around the first active emergency or default city center (Bengaluru 12.9716, 77.5946)
  const center = active[0]?.location ?? { lat: 12.9716, lng: 77.5946 };

  // Map roughly +/- 0.03 deg (~3.3 km) onto a 600x360 SVG viewport
  const spanDeg = 0.04;
  const project = (lat: number, lng: number) => {
    const x = 300 + ((lng - center.lng) / spanDeg) * 500;
    const y = 180 - ((lat - center.lat) / spanDeg) * 300;
    return {
      x: Math.max(24, Math.min(576, x)),
      y: Math.max(24, Math.min(336, y)),
    };
  };

  // Approximate pixels per meter for radius ring
  const metersPerDeg = 111_000;
  const pxPerMeter = 300 / (spanDeg * metersPerDeg);

  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
      <div className="mb-3 flex items-center justify-between">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-slate-200">
            Live Road Alert Radar
          </h2>
          <p className="text-xs text-slate-400">
            Centered at {center.lat.toFixed(4)}, {center.lng.toFixed(4)} •
            Standard radius {settings.alertRadiusMeters}m / Critical{" "}
            {settings.criticalRadiusMeters}m
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300">
          <span
            className={`h-2 w-2 rounded-full ${
              active.length > 0 ? "bg-red-500 animate-ping" : "bg-emerald-500"
            }`}
          />
          {active.length} Active Beacon{active.length === 1 ? "" : "s"}
        </span>
      </div>

      <div className="relative overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
        <svg viewBox="0 0 600 360" className="w-full h-72 select-none">
          {/* Grid lines */}
          <defs>
            <pattern
              id="grid"
              width="40"
              height="40"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="#1e293b"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="600" height="360" fill="url(#grid)" />

          {/* Crosshair */}
          <line
            x1="300"
            y1="0"
            x2="300"
            y2="360"
            stroke="#334155"
            strokeDasharray="4 4"
          />
          <line
            x1="0"
            y1="180"
            x2="600"
            y2="180"
            stroke="#334155"
            strokeDasharray="4 4"
          />

          {active.map((em) => {
            const pt = project(em.location.lat, em.location.lng);
            const radiusMeters = getEffectiveAlertRadius(em.severity, settings);
            const radiusPx = Math.max(
              24,
              Math.min(170, radiusMeters * pxPerMeter)
            );
            const isCritical = em.severity === "critical";
            const ringColor = isCritical ? "#ef4444" : "#f59e0b";

            return (
              <g key={em.id}>
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={radiusPx}
                  fill={ringColor}
                  fillOpacity={0.12}
                  stroke={ringColor}
                  strokeOpacity={0.6}
                  strokeDasharray="6 4"
                />
                <circle
                  cx={pt.x}
                  cy={pt.y}
                  r={10}
                  fill={ringColor}
                  fillOpacity={0.35}
                />
                <circle cx={pt.x} cy={pt.y} r={5} fill={ringColor} />
                <text
                  x={pt.x + 12}
                  y={pt.y - 6}
                  fill="#f8fafc"
                  fontSize="11"
                  fontWeight="700"
                >
                  {em.vehicleNumber}
                </text>
                <text
                  x={pt.x + 12}
                  y={pt.y + 8}
                  fill="#94a3b8"
                  fontSize="10"
                >
                  {em.roadName || em.destination || em.severity.toUpperCase()}
                  {em.location.speedKmh ? ` • ${Math.round(em.location.speedKmh)} km/h` : ""}
                </text>
              </g>
            );
          })}

          {active.length === 0 && (
            <text
              x="300"
              y="184"
              textAnchor="middle"
              fill="#64748b"
              fontSize="13"
            >
              No active ambulance emergencies — all roads clear
            </text>
          )}
        </svg>
      </div>
    </div>
  );
}
