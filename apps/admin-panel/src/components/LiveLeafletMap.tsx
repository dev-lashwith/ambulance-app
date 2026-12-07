"use client";

import React, { useEffect, useRef } from "react";
import type L from "leaflet";
import {
  getEffectiveAlertRadius,
  type EmergencyIncident,
  type PublicListenerInfo,
  type SystemSettings,
} from "@ambulance/shared";

interface LiveLeafletMapProps {
  emergencies: EmergencyIncident[];
  publicListeners: PublicListenerInfo[];
  settings: SystemSettings;
  focusedEmergencyId?: string | null;
}

export function LiveLeafletMap({
  emergencies,
  publicListeners,
  settings,
  focusedEmergencyId,
}: LiveLeafletMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const leafletRef = useRef<typeof L | null>(null);

  const active = emergencies.filter((e) => e.status === "active");

  useEffect(() => {
    let cancelled = false;

    (async () => {
      if (!containerRef.current || mapRef.current) return;
      const leaflet = (await import("leaflet")).default;
      if (cancelled || !containerRef.current) return;

      leafletRef.current = leaflet;
      const map = leaflet.map(containerRef.current, {
        center: [12.9716, 77.5946],
        zoom: 14,
        zoomControl: true,
      });

      leaflet
        .tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
          attribution: "&copy; OpenStreetMap contributors",
          maxZoom: 19,
        })
        .addTo(map);

      const group = leaflet.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;
    })();

    return () => {
      cancelled = true;
      mapRef.current?.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    const leaflet = leafletRef.current;
    if (!map || !group || !leaflet) return;

    group.clearLayers();

    for (const listener of publicListeners) {
      const icon = leaflet.divIcon({
        className: "",
        html: '<div class="public-listener-dot"></div>',
        iconSize: [11, 11],
        iconAnchor: [5, 5],
      });
      leaflet
        .marker([listener.lat, listener.lng], { icon })
        .bindPopup(
          `<strong>Public Road User</strong><br/>${listener.lat.toFixed(4)}, ${listener.lng.toFixed(4)}`
        )
        .addTo(group);
    }

    for (const em of active) {
      const radiusMeters = getEffectiveAlertRadius(em.severity, settings);
      const isCritical = em.severity === "critical";
      const color = isCritical ? "#dc2626" : "#d97706";

      leaflet
        .circle([em.location.lat, em.location.lng], {
          radius: radiusMeters,
          color,
          weight: 1.5,
          dashArray: "6 4",
          fillColor: color,
          fillOpacity: 0.1,
        })
        .addTo(group);

      if (em.plannedRoute && em.plannedRoute.length >= 2) {
        leaflet
          .polyline(
            em.plannedRoute.map((pt) => [pt.lat, pt.lng] as [number, number]),
            {
              color: "#d97706",
              weight: 4,
              opacity: 0.85,
              dashArray: "8 6",
            }
          )
          .addTo(group);
      }

      if (em.routeHistory && em.routeHistory.length >= 2) {
        leaflet
          .polyline(
            em.routeHistory.map((pt) => [pt.lat, pt.lng] as [number, number]),
            {
              color: "#dc2626",
              weight: 5,
              opacity: 0.9,
            }
          )
          .addTo(group);
      }

      if (em.destinationLocation) {
        const hospIcon = leaflet.divIcon({
          className: "",
          html: '<div class="hospital-pin">H</div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        leaflet
          .marker([em.destinationLocation.lat, em.destinationLocation.lng], {
            icon: hospIcon,
          })
          .bindPopup(`<strong>${em.destination ?? "Destination Hospital"}</strong>`)
          .addTo(group);
      }

      const ambIcon = leaflet.divIcon({
        className: "",
        html: '<div class="ambulance-dot"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });

      leaflet
        .marker([em.location.lat, em.location.lng], { icon: ambIcon })
        .bindPopup(
          `<div style="font-size:12px;">
            <strong>${em.vehicleNumber}</strong> (${em.severity.toUpperCase()})<br/>
            Driver: ${em.driverName}<br/>
            Road: ${em.roadName ?? "Active Corridor"}<br/>
            Speed: ${em.location.speedKmh ? `${Math.round(em.location.speedKmh)} km/h` : "—"}
          </div>`
        )
        .addTo(group);
    }

    const focusTarget =
      active.find((e) => e.id === focusedEmergencyId) ?? active[0];
    if (focusTarget) {
      map.panTo([focusTarget.location.lat, focusTarget.location.lng], {
        animate: true,
      });
    }
  }, [active, focusedEmergencyId, publicListeners, settings]);

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Live Road Corridor Map
          </h2>
          <p className="text-xs text-slate-500">
            Red = driven path, Amber = planned route, Blue = public users
          </p>
        </div>
        <span className="rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-700">
          {active.length} Active
        </span>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200">
        <div ref={containerRef} className="h-96 w-full" />
      </div>
    </div>
  );
}
