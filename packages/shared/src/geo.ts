import {
  type AlertLevel,
  type CardinalDirection,
  CORRIDOR_TOLERANCE_METERS,
  DEFAULT_SETTINGS,
  type EmergencyIncident,
  type EmergencySeverity,
  type ProximityAlert,
  type RoutePoint,
  type SystemSettings,
} from './types.ts';

const EARTH_RADIUS_METERS = 6371000;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

function toDegrees(radians: number): number {
  return (radians * 180) / Math.PI;
}

export function calculateDistanceMeters(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return Math.round(EARTH_RADIUS_METERS * c);
}

/**
 * Shortest distance in meters from `point` to segment [segA, segB] using a local equirectangular projection.
 */
export function distanceToSegmentMeters(
  point: { lat: number; lng: number },
  segA: { lat: number; lng: number },
  segB: { lat: number; lng: number }
): number {
  const refLatRad = toRadians(point.lat);
  const metersPerDegLat = 111132;
  const metersPerDegLng = 111320 * Math.cos(refLatRad);

  const px = 0;
  const py = 0;
  const ax = (segA.lng - point.lng) * metersPerDegLng;
  const ay = (segA.lat - point.lat) * metersPerDegLat;
  const bx = (segB.lng - point.lng) * metersPerDegLng;
  const by = (segB.lat - point.lat) * metersPerDegLat;

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) {
    return Math.round(Math.hypot(px - ax, py - ay));
  }

  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  const projX = ax + t * dx;
  const projY = ay + t * dy;
  return Math.round(Math.hypot(px - projX, py - projY));
}

export function distanceToPolylineMeters(
  point: { lat: number; lng: number },
  polyline: RoutePoint[]
): number | null {
  if (!polyline || polyline.length === 0) return null;
  if (polyline.length === 1) {
    return calculateDistanceMeters(point, polyline[0]);
  }
  let minMeters = Infinity;
  for (let i = 0; i < polyline.length - 1; i++) {
    const d = distanceToSegmentMeters(point, polyline[i], polyline[i + 1]);
    if (d < minMeters) minMeters = d;
  }
  return Math.round(minMeters);
}

export function calculateBearingDegrees(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number }
): number {
  const lat1 = toRadians(from.lat);
  const lat2 = toRadians(to.lat);
  const dLng = toRadians(to.lng - from.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  const bearing = (toDegrees(Math.atan2(y, x)) + 360) % 360;
  return Math.round(bearing);
}

const CARDINALS: CardinalDirection[] = [
  'N',
  'NE',
  'E',
  'SE',
  'S',
  'SW',
  'W',
  'NW',
];

export function bearingToCardinal(degrees: number): CardinalDirection {
  const normalized = ((degrees % 360) + 360) % 360;
  const index = Math.round(normalized / 45) % 8;
  return CARDINALS[index];
}

export function formatDistance(meters: number): string {
  if (meters < 1000) {
    return `${Math.max(0, Math.round(meters))} m`;
  }
  const km = Math.round(meters / 100) / 10;
  return `${km.toFixed(1)} km`;
}

export function getEffectiveAlertRadius(
  severity: EmergencySeverity,
  settings: SystemSettings = DEFAULT_SETTINGS
): number {
  if (severity === 'critical') {
    return Math.max(settings.criticalRadiusMeters, settings.alertRadiusMeters);
  }
  return settings.alertRadiusMeters;
}

export function classifyAlertLevel(distanceMeters: number): AlertLevel {
  if (distanceMeters <= 400) {
    return 'immediate';
  }
  if (distanceMeters <= 1000) {
    return 'approaching';
  }
  return 'nearby';
}

export function estimateEtaSeconds(
  distanceMeters: number,
  speedKmh?: number | null
): number | null {
  if (!speedKmh || speedKmh <= 1) {
    return null;
  }
  const metersPerSecond = (speedKmh * 1000) / 3600;
  return Math.max(1, Math.round(distanceMeters / metersPerSecond));
}

export function decodeEncodedPolyline(
  encoded: string,
  precision = 5
): RoutePoint[] {
  if (!encoded) return [];
  const factor = Math.pow(10, precision);
  const points: RoutePoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let byte = 0;
    let shift = 0;
    let result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLat = result & 1 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    shift = 0;
    result = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20 && index < encoded.length);
    const dLng = result & 1 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    points.push({
      lat: Number((lat / factor).toFixed(6)),
      lng: Number((lng / factor).toFixed(6)),
    });
  }

  return points;
}

export function buildCircleRing(
  center: { lat: number; lng: number },
  radiusMeters: number,
  steps = 48
): Array<[number, number]> {
  const ring: Array<[number, number]> = [];
  const latRad = toRadians(center.lat);
  const metersPerDegLat = 111132;
  const metersPerDegLng = 111320 * Math.cos(latRad);

  for (let i = 0; i <= steps; i++) {
    const angle = (i / steps) * 2 * Math.PI;
    const dLng = (Math.cos(angle) * radiusMeters) / metersPerDegLng;
    const dLat = (Math.sin(angle) * radiusMeters) / metersPerDegLat;
    ring.push([center.lng + dLng, center.lat + dLat]);
  }
  return ring;
}

export function evaluateNearbyEmergencies(
  userLocation: { lat: number; lng: number },
  emergencies: EmergencyIncident[],
  settings: SystemSettings = DEFAULT_SETTINGS
): ProximityAlert[] {
  return emergencies
    .filter((item) => item.status === 'active')
    .map((emergency) => {
      const distanceMeters = calculateDistanceMeters(
        userLocation,
        emergency.location
      );
      const radius = getEffectiveAlertRadius(emergency.severity, settings);
      const bearingDegrees = calculateBearingDegrees(
        userLocation,
        emergency.location
      );
      const cardinalDirection = bearingToCardinal(bearingDegrees);
      const etaSeconds = estimateEtaSeconds(
        distanceMeters,
        emergency.location.speedKmh
      );

      const corridorPoints =
        emergency.plannedRoute && emergency.plannedRoute.length >= 2
          ? emergency.plannedRoute
          : emergency.routeHistory;
      const corridorDistanceMeters = distanceToPolylineMeters(
        userLocation,
        corridorPoints
      );
      const onCorridor =
        corridorDistanceMeters !== null &&
        corridorDistanceMeters <= CORRIDOR_TOLERANCE_METERS;

      return {
        emergency,
        distanceMeters,
        corridorDistanceMeters,
        onCorridor,
        etaSeconds,
        bearingDegrees,
        cardinalDirection,
        isWithinAlertRadius: distanceMeters <= radius || onCorridor,
        alertLevel: classifyAlertLevel(distanceMeters),
      };
    })
    .filter((alert) => alert.isWithinAlertRadius)
    .sort((a, b) => a.distanceMeters - b.distanceMeters);
}
