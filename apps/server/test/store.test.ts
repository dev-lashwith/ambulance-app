import test from 'node:test';
import assert from 'node:assert/strict';
import { EmergencyStore } from '../src/store.ts';

test('EmergencyStore starts, updates location, and resolves emergencies cleanly', () => {
  const store = new EmergencyStore();
  const incident = store.startEmergency({
    ambulanceId: 'amb-108',
    vehicleNumber: 'KA-01-AMB-108',
    driverName: 'Ravi Kumar',
    severity: 'critical',
    destination: 'City Trauma Center',
    roadName: 'MG Road',
    location: { lat: 12.9716, lng: 77.5946, speedKmh: 55 },
  });

  assert.equal(incident.status, 'active');
  assert.equal(store.getSnapshot().ambulances.find((a) => a.id === 'amb-108')?.status, 'on_emergency');

  const moved = store.updateEmergencyLocation({
    emergencyId: incident.id,
    lat: 12.975,
    lng: 77.599,
    speedKmh: 62,
    roadName: 'Brigade Road',
  });
  assert.ok(moved);
  assert.equal(moved.roadName, 'Brigade Road');
  assert.equal(moved.location.speedKmh, 62);
  assert.equal(moved.routeHistory.length, 2);

  const ended = store.endEmergency(incident.id, 'resolved');
  assert.ok(ended);
  assert.equal(ended.status, 'resolved');
  assert.equal(store.getSnapshot().ambulances.find((a) => a.id === 'amb-108')?.status, 'available');
});

test('EmergencyStore auto-resolves prior active emergency when same ambulance starts a new one', () => {
  const store = new EmergencyStore();
  const first = store.startEmergency({
    ambulanceId: 'amb-112',
    vehicleNumber: 'KA-01-AMB-112',
    driverName: 'Anitha Nair',
    severity: 'urgent',
    location: { lat: 12.97, lng: 77.59 },
  });
  const second = store.startEmergency({
    ambulanceId: 'amb-112',
    vehicleNumber: 'KA-01-AMB-112',
    driverName: 'Anitha Nair',
    severity: 'critical',
    location: { lat: 12.98, lng: 77.6 },
  });

  const all = store.getSnapshot().emergencies;
  const firstAfter = all.find((e) => e.id === first.id);
  const secondAfter = all.find((e) => e.id === second.id);
  assert.equal(firstAfter?.status, 'resolved');
  assert.equal(secondAfter?.status, 'active');
});

test('EmergencyStore clamps settings to safe minimums', () => {
  const store = new EmergencyStore();
  const updated = store.updateSettings({
    alertRadiusMeters: 1200,
    criticalRadiusMeters: 800,
    staleTimeoutSeconds: 5,
    olaMapsApiKey: 'test-ola-key',
  });
  assert.equal(updated.alertRadiusMeters, 1200);
  assert.equal(updated.criticalRadiusMeters, 1200);
  assert.equal(updated.staleTimeoutSeconds, 120);
  assert.equal(updated.olaMapsApiKey, 'test-ola-key');
});

test('EmergencyStore authenticates driver PINs and manages dispatch acceptance lifecycle', () => {
  const store = new EmergencyStore();
  const badLogin = store.authenticateDriver('KA-01-AMB-108', '9999');
  assert.equal(badLogin.ok, false);

  const goodLogin = store.authenticateDriver('ka-01-amb-108', '1108');
  assert.equal(goodLogin.ok, true);
  assert.equal(goodLogin.unit?.id, 'amb-108');

  const dispatch = store.createDispatch({
    ambulanceId: 'amb-108',
    severity: 'critical',
    pickupRoad: 'MG Road',
    destination: 'City Trauma Center',
    patientSummary: 'Cardiac arrest, priority 1',
  });
  assert.ok(dispatch);
  assert.equal(dispatch.status, 'pending');

  const { dispatch: accepted, incident } = store.respondToDispatch({
    dispatchId: dispatch.id,
    action: 'accept',
    location: { lat: 12.9716, lng: 77.5946 },
  });
  assert.equal(accepted?.status, 'accepted');
  assert.ok(incident);
  assert.equal(incident.dispatchId, dispatch.id);

  store.endEmergency(incident.id, 'resolved');
  const completed = store.getSnapshot().dispatches.find((d) => d.id === dispatch.id);
  assert.equal(completed?.status, 'completed');
});
