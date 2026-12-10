import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { EmergencyStore } from '../src/store.ts';
import { createRealtimeServer } from '../src/app.ts';

test('HTTP API starts, updates, and ends an emergency with live state sync', async () => {
  const store = new EmergencyStore();
  const { httpServer } = createRealtimeServer(store);

  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);

    const startRes = await fetch(`${baseUrl}/api/emergencies/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ambulanceId: 'amb-108',
        vehicleNumber: 'KA-01-AMB-108',
        driverName: 'Ravi Kumar',
        severity: 'critical',
        roadName: 'MG Road',
        location: { lat: 12.9716, lng: 77.5946, speedKmh: 50 },
      }),
    });
    assert.equal(startRes.status, 201);
    const created = (await startRes.json()) as { id: string; status: string };
    assert.equal(created.status, 'active');

    const moveRes = await fetch(`${baseUrl}/api/emergencies/${created.id}/location`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: 12.974, lng: 77.597, speedKmh: 60 }),
    });
    assert.equal(moveRes.status, 200);

    const routeRes = await fetch(
      `${baseUrl}/api/route?fromLat=12.9716&fromLng=77.5946&toLat=12.9792&toLng=77.6035`
    );
    assert.equal(routeRes.status, 200);
    const routeBody = (await routeRes.json()) as { points: Array<{ lat: number; lng: number }> };
    assert.ok(routeBody.points.length >= 2);

    const endRes = await fetch(`${baseUrl}/api/emergencies/${created.id}/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'resolved' }),
    });
    assert.equal(endRes.status, 200);
    const ended = (await endRes.json()) as { status: string };
    assert.equal(ended.status, 'resolved');

    const loginRes = await fetch(`${baseUrl}/api/auth/driver-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ vehicleNumber: 'KA-01-AMB-112', pin: '1112' }),
    });
    assert.equal(loginRes.status, 200);

    const dispatchRes = await fetch(`${baseUrl}/api/dispatches`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ambulanceId: 'amb-112',
        severity: 'urgent',
        pickupRoad: 'Ring Road',
        destination: 'St. John Hospital',
        patientSummary: 'Road trauma',
      }),
    });
    assert.equal(dispatchRes.status, 201);
    const dispatch = (await dispatchRes.json()) as { id: string; status: string };
    assert.equal(dispatch.status, 'pending');

    const analyticsRes = await fetch(`${baseUrl}/api/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = (await analyticsRes.json()) as { totalIncidents: number };
    assert.equal(analytics.totalIncidents, 1);

    const placesRes = await fetch(`${baseUrl}/api/places/search?q=Trauma`);
    assert.equal(placesRes.status, 200);
    const placesBody = (await placesRes.json()) as { places: Array<{ name: string }> };
    assert.ok(placesBody.places.length >= 1);

    const revRes = await fetch(`${baseUrl}/api/places/reverse?lat=12.9716&lng=77.5946`);
    assert.equal(revRes.status, 200);
    const revBody = (await revRes.json()) as { name: string };
    assert.ok(revBody.name.length > 0);

    // Siren preset update + custom audio upload/fetch/delete
    const presetRes = await fetch(`${baseUrl}/api/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sirenPreset: 'wail' }),
    });
    assert.equal(presetRes.status, 200);
    const presetSettings = (await presetRes.json()) as { sirenPreset?: string };
    assert.equal(presetSettings.sirenPreset, 'wail');

    const sampleBytes = Buffer.from('RIFFtest-audio');
    const uploadRes = await fetch(`${baseUrl}/api/siren/upload`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileName: 'alert.wav',
        mimeType: 'audio/wav',
        dataBase64: sampleBytes.toString('base64'),
      }),
    });
    assert.equal(uploadRes.status, 201);
    const uploadSettings = (await uploadRes.json()) as {
      sirenPreset?: string;
      customSirenName?: string;
      customSirenUrl?: string;
    };
    assert.equal(uploadSettings.sirenPreset, 'custom');
    assert.equal(uploadSettings.customSirenName, 'alert.wav');
    assert.ok(uploadSettings.customSirenUrl?.startsWith('/api/siren/custom?v='));

    const fetchAudioRes = await fetch(`${baseUrl}${uploadSettings.customSirenUrl}`);
    assert.equal(fetchAudioRes.status, 200);
    assert.equal(fetchAudioRes.headers.get('content-type'), 'audio/wav');
    const downloaded = Buffer.from(await fetchAudioRes.arrayBuffer());
    assert.equal(downloaded.toString(), 'RIFFtest-audio');

    const deleteAudioRes = await fetch(`${baseUrl}/api/siren/custom`, {
      method: 'DELETE',
    });
    assert.equal(deleteAudioRes.status, 200);
    const clearedSettings = (await deleteAudioRes.json()) as {
      sirenPreset?: string;
      customSirenUrl?: string;
    };
    assert.equal(clearedSettings.sirenPreset, 'hilo');
    assert.equal(clearedSettings.customSirenUrl, '');
  } finally {
    await new Promise<void>((resolve, reject) =>
      httpServer.close((err) => (err ? reject(err) : resolve()))
    );
  }
});
