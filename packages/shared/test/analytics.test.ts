import test from 'node:test';
import assert from 'node:assert/strict';
import { computeEmergencyAnalytics } from '../src/analytics.ts';
import type { EmergencyIncident } from '../src/types.ts';

test('computeEmergencyAnalytics summarizes counts, durations, and vehicle breakdown', () => {
  const incidents: EmergencyIncident[] = [
    {
      id: 'em-1',
      ambulanceId: 'amb-108',
      vehicleNumber: 'KA-01-AMB-108',
      driverName: 'Ravi',
      severity: 'critical',
      status: 'resolved',
      location: { lat: 12.97, lng: 77.59, updatedAt: '2026-12-05T09:05:00.000Z' },
      routeHistory: [],
      startedAt: '2026-12-05T09:00:00.000Z',
      endedAt: '2026-12-05T09:05:00.000Z', // 300s
    },
    {
      id: 'em-2',
      ambulanceId: 'amb-108',
      vehicleNumber: 'KA-01-AMB-108',
      driverName: 'Ravi',
      severity: 'urgent',
      status: 'resolved',
      location: { lat: 12.97, lng: 77.59, updatedAt: '2026-12-05T10:10:00.000Z' },
      routeHistory: [],
      startedAt: '2026-12-05T10:00:00.000Z',
      endedAt: '2026-12-05T10:10:00.000Z', // 600s
    },
    {
      id: 'em-3',
      ambulanceId: 'amb-112',
      vehicleNumber: 'KA-01-AMB-112',
      driverName: 'Anitha',
      severity: 'critical',
      status: 'active',
      location: { lat: 12.98, lng: 77.6, updatedAt: '2026-12-05T11:00:00.000Z' },
      routeHistory: [],
      startedAt: '2026-12-05T11:00:00.000Z',
    },
  ];

  const stats = computeEmergencyAnalytics(incidents);
  assert.equal(stats.totalIncidents, 3);
  assert.equal(stats.activeCount, 1);
  assert.equal(stats.resolvedCount, 2);
  assert.equal(stats.criticalCount, 2);
  assert.equal(stats.urgentCount, 1);
  assert.equal(stats.averageDurationSeconds, 450);
  assert.equal(stats.byVehicle[0].vehicleNumber, 'KA-01-AMB-108');
  assert.equal(stats.byVehicle[0].total, 2);
});
