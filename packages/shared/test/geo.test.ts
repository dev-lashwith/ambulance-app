import test from 'node:test';
import assert from 'node:assert/strict';
import {
  bearingToCardinal,
  buildCircleRing,
  calculateBearingDegrees,
  calculateDistanceMeters,
  classifyAlertLevel,
  decodeEncodedPolyline,
  distanceToPolylineMeters,
  evaluateNearbyEmergencies,
  formatDistance,
  getEffectiveAlertRadius,
} from '../src/geo.ts';
import { DEFAULT_SETTINGS, type EmergencyIncident } from '../src/types.ts';

test('calculateDistanceMeters returns ~0 for identical coordinates and accurate distance for nearby points', () => {
  const origin = { lat: 12.9716, lng: 77.5946 };
  assert.equal(calculateDistanceMeters(origin, origin), 0);

  const north = { lat: 12.9816, lng: 77.5946 };
  const dist = calculateDistanceMeters(origin, north);
  assert.ok(dist > 1050 && dist < 1150, `Expected ~1112m, got ${dist}`);
});

test('calculateBearingDegrees and bearingToCardinal identify direction accurately', () => {
  const from = { lat: 12.9716, lng: 77.5946 };
  const north = { lat: 12.9816, lng: 77.5946 };
  const east = { lat: 12.9716, lng: 77.6046 };

  assert.equal(bearingToCardinal(calculateBearingDegrees(from, north)), 'N');
  assert.equal(bearingToCardinal(calculateBearingDegrees(from, east)), 'E');
});

test('formatDistance formats meters below 1km and km above 1km', () => {
  assert.equal(formatDistance(340), '340 m');
  assert.equal(formatDistance(1450), '1.5 km');
});

test('distanceToPolylineMeters detects points on or near a road corridor', () => {
  const corridor = [
    { lat: 12.9716, lng: 77.5946 },
    { lat: 12.9716, lng: 77.6146 },
  ];
  const onRoad = { lat: 12.9718, lng: 77.6046 }; // ~22m off east-west road
  const farSideStreet = { lat: 12.98, lng: 77.6046 }; // ~930m off road

  const d1 = distanceToPolylineMeters(onRoad, corridor);
  const d2 = distanceToPolylineMeters(farSideStreet, corridor);
  assert.ok(d1 !== null && d1 < 40, `Expected <40m, got ${d1}`);
  assert.ok(d2 !== null && d2 > 850, `Expected >850m, got ${d2}`);
});

test('evaluateNearbyEmergencies filters active incidents and flags onCorridor alerts', () => {
  const user = { lat: 12.9716, lng: 77.5946 };
  const baseIncident: Omit<EmergencyIncident, 'id' | 'severity' | 'status' | 'location' | 'routeHistory'> = {
    ambulanceId: 'amb-1',
    vehicleNumber: 'KA-01-AMB-108',
    driverName: 'Ravi Kumar',
    startedAt: '2026-12-05T09:00:00.000Z',
  };

  const emergencies: EmergencyIncident[] = [
    {
      ...baseIncident,
      id: 'far-urgent',
      severity: 'urgent',
      status: 'active',
      location: { lat: 13.02, lng: 77.5946, speedKmh: 50, updatedAt: '2026-12-05T09:00:00.000Z' },
      routeHistory: [{ lat: 13.02, lng: 77.5946 }],
    },
    {
      ...baseIncident,
      id: 'close-critical',
      severity: 'critical',
      status: 'active',
      location: { lat: 12.974, lng: 77.5946, speedKmh: 60, updatedAt: '2026-12-05T09:00:00.000Z' },
      routeHistory: [{ lat: 12.974, lng: 77.5946 }],
      plannedRoute: [
        { lat: 12.974, lng: 77.5946 },
        { lat: 12.9716, lng: 77.5946 },
      ],
    },
    {
      ...baseIncident,
      id: 'medium-critical',
      severity: 'critical',
      status: 'active',
      location: { lat: 12.99, lng: 77.5946, speedKmh: 45, updatedAt: '2026-12-05T09:00:00.000Z' },
      routeHistory: [{ lat: 12.99, lng: 77.5946 }],
    },
    {
      ...baseIncident,
      id: 'resolved-close',
      severity: 'critical',
      status: 'resolved',
      location: { lat: 12.972, lng: 77.5946, speedKmh: 60, updatedAt: '2026-12-05T09:00:00.000Z' },
      routeHistory: [{ lat: 12.972, lng: 77.5946 }],
    },
  ];

  const alerts = evaluateNearbyEmergencies(user, emergencies, DEFAULT_SETTINGS);
  assert.equal(alerts.length, 2);
  assert.equal(alerts[0].emergency.id, 'close-critical');
  assert.equal(alerts[0].onCorridor, true);
  assert.equal(alerts[0].alertLevel, 'immediate');
  assert.equal(alerts[1].emergency.id, 'medium-critical');
  assert.equal(alerts[1].onCorridor, false);
  assert.equal(classifyAlertLevel(alerts[1].distanceMeters), 'nearby');
  assert.equal(getEffectiveAlertRadius('critical', DEFAULT_SETTINGS), 2500);
});

test('decodeEncodedPolyline decodes Ola/Google encoded polylines and buildCircleRing closes loop', () => {
  const pts = decodeEncodedPolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(pts.length, 3);
  assert.ok(Math.abs(pts[0].lat - 38.5) < 0.001);
  assert.ok(Math.abs(pts[0].lng - -120.2) < 0.001);

  const ring = buildCircleRing({ lat: 12.9716, lng: 77.5946 }, 1500, 16);
  assert.equal(ring.length, 17);
  assert.deepEqual(ring[0], ring[ring.length - 1]);
});
