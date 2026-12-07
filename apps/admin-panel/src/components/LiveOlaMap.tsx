"use client";

import React, { useEffect, useRef, useState } from "react";
import {
  buildCircleRing,
  getEffectiveAlertRadius,
  type EmergencyIncident,
  type PublicListenerInfo,
  type SystemSettings,
} from "@ambulance/shared";
import { LiveLeafletMap } from "./LiveLeafletMap";

interface LiveOlaMapProps {
  emergencies: EmergencyIncident[];
  publicListeners: PublicListenerInfo[];
  settings: SystemSettings;
  serverUrl: string;
  focusedEmergencyId?: string | null;
}

const ENV_OLA_KEY = process.env.NEXT_PUBLIC_OLA_MAPS_API_KEY ?? "";
const OLA_LIGHT_STYLE =
  "https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json";

export function LiveOlaMap({
  emergencies,
  publicListeners,
  settings,
  serverUrl,
  focusedEmergencyId,
}: LiveOlaMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const olaSdkRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const [mapReady, setMapReady] = useState(false);
  const [olaError, setOlaError] = useState("");
  const [olaAuth, setOlaAuth] = useState<{
    mode: "oauth" | "api_key" | "none";
    accessToken?: string;
    apiKey?: string;
    error?: string;
  }>({
    mode: ENV_OLA_KEY ? "api_key" : "none",
    apiKey: ENV_OLA_KEY || undefined,
  });

  const active = emergencies.filter((e) => e.status === "active");

  useEffect(() => {
    let cancelled = false;

    const resolveAuth = async () => {
      try {
        const res = await fetch(`${serverUrl}/api/ola/token`);
        if (res.ok) {
          const data = await res.json();
          if (!cancelled) {
            if (data.error) setOlaError(data.error);
            else setOlaError("");
            setOlaAuth(data);
          }
          return;
        }
      } catch {
        // Fallback to settings key if server token check fails
      }

      if (!cancelled) {
        const key = (settings.olaMapsApiKey || ENV_OLA_KEY).trim();
        setOlaAuth(key ? { mode: "api_key", apiKey: key } : { mode: "none" });
      }
    };

    resolveAuth();
    return () => {
      cancelled = true;
    };
  }, [
    serverUrl,
    settings.olaMapsApiKey,
    settings.olaMapsClientId,
    settings.hasOlaClientSecret,
  ]);

  const hasCredentials =
    (olaAuth.mode === "oauth" && Boolean(olaAuth.accessToken)) ||
    (olaAuth.mode === "api_key" && Boolean(olaAuth.apiKey));

  useEffect(() => {
    if (!hasCredentials) {
      mapRef.current?.remove?.();
      mapRef.current = null;
      setMapReady(false);
      return;
    }

    let cancelled = false;
    setOlaError("");
    setMapReady(false);

    (async () => {
      if (!containerRef.current) return;
      try {
        const sdk = await import("olamaps-web-sdk");
        if (cancelled || !containerRef.current) return;

        olaSdkRef.current = sdk.OlaMaps;
        const olaMaps = new sdk.OlaMaps({
          apiKey: olaAuth.apiKey ?? "",
          accessToken: olaAuth.accessToken,
        });
        const map = await olaMaps.init({
          style: OLA_LIGHT_STYLE,
          container: containerRef.current,
          center: [77.5946, 12.9716],
          zoom: 13.5,
        });

        if (cancelled) {
          map?.remove?.();
          return;
        }

        mapRef.current = map;

        const onLoad = () => {
          if (cancelled) return;
          if (!map.getSource("radius-source")) {
            map.addSource("radius-source", {
              type: "geojson",
              data: { type: "FeatureCollection", features: [] },
            });
            map.addLayer({
              id: "radius-fill",
              type: "fill",
              source: "radius-source",
              paint: { "fill-color": "#dc2626", "fill-opacity": 0.1 },
            });
            map.addLayer({
              id: "radius-line",
              type: "line",
              source: "radius-source",
              paint: {
                "line-color": "#dc2626",
                "line-width": 1.5,
                "line-dasharray": [4, 3],
              },
            });
          }

          if (!map.getSource("planned-route-source")) {
            map.addSource("planned-route-source", {
              type: "geojson",
              data: { type: "FeatureCollection", features: [] },
            });
            map.addLayer({
              id: "planned-route-layer",
              type: "line",
              source: "planned-route-source",
              layout: { "line-join": "round", "line-cap": "round" },
              paint: {
                "line-color": "#d97706",
                "line-width": 4,
                "line-dasharray": [3, 2],
              },
            });
          }

          if (!map.getSource("driven-route-source")) {
            map.addSource("driven-route-source", {
              type: "geojson",
              data: { type: "FeatureCollection", features: [] },
            });
            map.addLayer({
              id: "driven-route-layer",
              type: "line",
              source: "driven-route-source",
              layout: { "line-join": "round", "line-cap": "round" },
              paint: { "line-color": "#dc2626", "line-width": 5 },
            });
          }

          setMapReady(true);
        };

        if (map.loaded?.()) {
          onLoad();
        } else {
          map.on("load", onLoad);
        }

        map.on("error", (ev: any) => {
          if (cancelled) return;
          const status = ev?.error?.status;
          const msg = ev?.error?.message || "";
          if (status === 401 || status === 403 || msg.includes("401")) {
            setOlaError(
              "Ola Maps returned 401 Unauthorized. Verify your API Key or Client ID + Client Secret in Krutrim / Ola Maps Console (and ensure localhost/domain is whitelisted)."
            );
          }
        });
      } catch (err) {
        if (!cancelled) {
          setOlaError(
            err instanceof Error ? err.message : "Failed to initialize Ola Maps"
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      for (const m of markersRef.current) {
        m.remove?.();
      }
      markersRef.current = [];
      mapRef.current?.remove?.();
      mapRef.current = null;
      setMapReady(false);
    };
  }, [hasCredentials, olaAuth.accessToken, olaAuth.apiKey]);

  useEffect(() => {
    const map = mapRef.current;
    const OlaMapsCtor = olaSdkRef.current;
    if (!map || !mapReady || !OlaMapsCtor) return;

    for (const m of markersRef.current) {
      m.remove?.();
    }
    markersRef.current = [];

    const radiusFeatures = active.map((em) => ({
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [
          buildCircleRing(
            em.location,
            getEffectiveAlertRadius(em.severity, settings)
          ),
        ],
      },
    }));

    const plannedFeatures = active
      .filter((em) => em.plannedRoute && em.plannedRoute.length >= 2)
      .map((em) => ({
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: em.plannedRoute!.map((pt) => [pt.lng, pt.lat]),
        },
      }));

    const drivenFeatures = active
      .filter((em) => em.routeHistory && em.routeHistory.length >= 2)
      .map((em) => ({
        type: "Feature",
        properties: {},
        geometry: {
          type: "LineString",
          coordinates: em.routeHistory.map((pt) => [pt.lng, pt.lat]),
        },
      }));

    map.getSource("radius-source")?.setData({
      type: "FeatureCollection",
      features: radiusFeatures,
    });
    map.getSource("planned-route-source")?.setData({
      type: "FeatureCollection",
      features: plannedFeatures,
    });
    map.getSource("driven-route-source")?.setData({
      type: "FeatureCollection",
      features: drivenFeatures,
    });

    for (const listener of publicListeners) {
      const el = document.createElement("div");
      el.className = "public-listener-dot";
      const marker = new OlaMapsCtor.Marker({ element: el })
        .setLngLat([listener.lng, listener.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    for (const em of active) {
      if (em.destinationLocation) {
        const hEl = document.createElement("div");
        hEl.className = "hospital-pin";
        hEl.textContent = "H";
        const hMarker = new OlaMapsCtor.Marker({ element: hEl })
          .setLngLat([em.destinationLocation.lng, em.destinationLocation.lat])
          .addTo(map);
        markersRef.current.push(hMarker);
      }

      const aEl = document.createElement("div");
      aEl.className = "ambulance-dot";
      aEl.title = `${em.vehicleNumber} (${em.severity})`;
      const aMarker = new OlaMapsCtor.Marker({ element: aEl })
        .setLngLat([em.location.lng, em.location.lat])
        .addTo(map);
      markersRef.current.push(aMarker);
    }

    const focusTarget =
      active.find((e) => e.id === focusedEmergencyId) ?? active[0];
    if (focusTarget) {
      map.panTo([focusTarget.location.lng, focusTarget.location.lat]);
    }
  }, [active, focusedEmergencyId, mapReady, publicListeners, settings]);

  if (!hasCredentials || olaError) {
    return (
      <div className="space-y-2">
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
          {olaError ? (
            <span>
              <strong>{olaError}</strong> Showing fallback street map.
            </span>
          ) : (
            <span>
              Enter your <strong>Ola Maps API Key</strong> or{" "}
              <strong>Client ID + Client Secret</strong> in Settings to load Ola
              Maps.
            </span>
          )}
        </div>
        <LiveLeafletMap
          emergencies={emergencies}
          publicListeners={publicListeners}
          settings={settings}
          focusedEmergencyId={focusedEmergencyId}
        />
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Ola Maps — Live Road Corridor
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
        <div ref={containerRef} className="h-96 w-full bg-slate-100" />
      </div>
    </div>
  );
}
