import crypto from 'node:crypto';
import http from 'node:http';
import express from 'express';
import cors from 'cors';
import { Server as SocketIOServer } from 'socket.io';
import {
  decodeEncodedPolyline,
  SOCKET_EVENTS,
  type AmbulanceUnit,
  type CreateDispatchPayload,
  type DriverLoginPayload,
  type RespondDispatchPayload,
  type RoutePoint,
  type StartEmergencyPayload,
  type SystemSettings,
  type UpdateLocationPayload,
} from '@ambulance/shared';
import { EmergencyStore } from './store.ts';

function buildInterpolatedRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
  steps = 6
): RoutePoint[] {
  const points: RoutePoint[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    points.push({
      lat: Number((from.lat + (to.lat - from.lat) * t).toFixed(6)),
      lng: Number((from.lng + (to.lng - from.lng) * t).toFixed(6)),
    });
  }
  return points;
}

const LOCAL_PLACES_DIRECTORY = [
  {
    id: 'local-city-trauma',
    name: 'City Trauma Center',
    address: 'Halasuru / MG Road East, Bengaluru',
    lat: 12.9794,
    lng: 77.6042,
  },
  {
    id: 'local-st-martha',
    name: "St. Martha's Hospital",
    address: 'Nrupathunga Road, Sampangi Rama Nagar, Bengaluru',
    lat: 12.9682,
    lng: 77.5882,
  },
  {
    id: 'local-manipal',
    name: 'Manipal Hospital',
    address: 'HAL Old Airport Road, Bengaluru',
    lat: 12.9592,
    lng: 77.6484,
  },
  {
    id: 'local-victoria',
    name: 'Victoria Hospital',
    address: 'Fort Road, Kalasipalyam, Bengaluru',
    lat: 12.9636,
    lng: 77.5738,
  },
  {
    id: 'local-mg-road',
    name: 'MG Road Junction',
    address: 'Mahatma Gandhi Road, Central Bengaluru',
    lat: 12.9716,
    lng: 77.5946,
  },
  {
    id: 'local-indiranagar',
    name: 'Indiranagar 100ft Road',
    address: 'Indiranagar, Bengaluru',
    lat: 12.9784,
    lng: 77.6408,
  },
  {
    id: 'local-koramangala',
    name: 'Koramangala Sony World Junction',
    address: 'Koramangala 4th Block, Bengaluru',
    lat: 12.9352,
    lng: 77.6245,
  },
];

export function createRealtimeServer(store: EmergencyStore) {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cors({ origin: '*' }));
  app.use(express.json({ limit: '8mb' }));

  const httpServer = http.createServer(app);
  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: '*',
      methods: ['GET', 'POST', 'PATCH'],
    },
  });

  const broadcastState = () => {
    io.emit(SOCKET_EVENTS.STATE_SYNC, store.getSnapshot());
  };

  let cachedOlaToken: {
    token: string;
    expiresAtMs: number;
    clientId: string;
  } | null = null;

  async function resolveOlaAccessToken(): Promise<{
    mode: 'oauth' | 'api_key' | 'none';
    accessToken?: string;
    apiKey?: string;
    error?: string;
  }> {
    const creds = store.getOlaCredentials();
    if (creds.clientId && creds.clientSecret) {
      const now = Date.now();
      if (
        cachedOlaToken &&
        cachedOlaToken.clientId === creds.clientId &&
        cachedOlaToken.expiresAtMs - 60_000 > now
      ) {
        return { mode: 'oauth', accessToken: cachedOlaToken.token };
      }

      try {
        const body = new URLSearchParams({
          grant_type: 'client_credentials',
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
        });
        const tokenRes = await fetch(
          'https://account.olamaps.io/realms/olamaps/protocol/openid-connect/token',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString(),
          }
        );
        if (!tokenRes.ok) {
          return {
            mode: 'oauth',
            error: `Ola OAuth token exchange failed (${tokenRes.status})`,
          };
        }
        const json = (await tokenRes.json()) as {
          access_token?: string;
          expires_in?: number;
        };
        if (json.access_token) {
          cachedOlaToken = {
            token: json.access_token,
            expiresAtMs: now + (json.expires_in ?? 1800) * 1000,
            clientId: creds.clientId,
          };
          return { mode: 'oauth', accessToken: json.access_token };
        }
      } catch (err) {
        return {
          mode: 'oauth',
          error:
            err instanceof Error
              ? err.message
              : 'Failed to reach Ola OAuth server',
        };
      }
    }

    if (creds.apiKey) {
      return { mode: 'api_key', apiKey: creds.apiKey };
    }

    return { mode: 'none' };
  }

  app.get('/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  app.get('/api/ola/token', async (_req, res) => {
    const auth = await resolveOlaAccessToken();
    res.json(auth);
  });

  app.get('/api/places/search', async (req, res) => {
    const query = String(req.query.q ?? '').trim();
    const lat = Number(req.query.lat ?? 12.9716);
    const lng = Number(req.query.lng ?? 77.5946);

    if (!query) {
      res.json({
        source: 'directory',
        places: LOCAL_PLACES_DIRECTORY,
      });
      return;
    }

    const olaAuth = await resolveOlaAccessToken();
    if (olaAuth.mode !== 'none' && (olaAuth.accessToken || olaAuth.apiKey)) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        const url =
          `https://api.olamaps.io/places/v1/autocomplete` +
          `?input=${encodeURIComponent(query)}&location=${lat},${lng}` +
          (olaAuth.apiKey ? `&api_key=${encodeURIComponent(olaAuth.apiKey)}` : '');
        const headers: Record<string, string> = {};
        if (olaAuth.accessToken) {
          headers.Authorization = `Bearer ${olaAuth.accessToken}`;
        }
        const olaRes = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timeout);

        if (olaRes.ok) {
          const json = (await olaRes.json()) as {
            predictions?: Array<{
              place_id?: string;
              description?: string;
              structured_formatting?: {
                main_text?: string;
                secondary_text?: string;
              };
              geometry?: { location?: { lat?: number; lng?: number } };
            }>;
          };
          const places = (json.predictions ?? [])
            .filter(
              (p) =>
                typeof p.geometry?.location?.lat === 'number' &&
                typeof p.geometry?.location?.lng === 'number'
            )
            .slice(0, 8)
            .map((p, idx) => ({
              id: p.place_id ?? `ola-${idx}`,
              name:
                p.structured_formatting?.main_text ||
                p.description ||
                query,
              address:
                p.structured_formatting?.secondary_text ||
                p.description ||
                '',
              lat: p.geometry!.location!.lat!,
              lng: p.geometry!.location!.lng!,
              source: 'ola-maps',
            }));

          if (places.length > 0) {
            res.json({ source: 'ola-maps', places });
            return;
          }
        }
      } catch {
        // Fall through to Nominatim / local directory
      }
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 3000);
      const nomUrl =
        `https://nominatim.openstreetmap.org/search?format=json&limit=6` +
        `&q=${encodeURIComponent(query)}`;
      const nomRes = await fetch(nomUrl, {
        headers: { 'User-Agent': 'AmbulanceEmergencyApp/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (nomRes.ok) {
        const rows = (await nomRes.json()) as Array<{
          place_id?: number;
          display_name?: string;
          name?: string;
          lat?: string;
          lon?: string;
        }>;
        const places = rows
          .map((r, idx) => {
            const parsedLat = Number(r.lat);
            const parsedLng = Number(r.lon);
            if (Number.isNaN(parsedLat) || Number.isNaN(parsedLng)) return null;
            const parts = (r.display_name ?? '').split(',');
            return {
              id: `osm-${r.place_id ?? idx}`,
              name: r.name || parts[0]?.trim() || query,
              address: parts.slice(1, 4).join(',').trim() || r.display_name || '',
              lat: parsedLat,
              lng: parsedLng,
              source: 'nominatim',
            };
          })
          .filter(Boolean);

        if (places.length > 0) {
          res.json({ source: 'nominatim', places });
          return;
        }
      }
    } catch {
      // Fall through to local directory filter
    }

    const qLower = query.toLowerCase();
    const matched = LOCAL_PLACES_DIRECTORY.filter(
      (p) =>
        p.name.toLowerCase().includes(qLower) ||
        p.address.toLowerCase().includes(qLower)
    );
    res.json({
      source: 'directory',
      places: matched.length > 0 ? matched : LOCAL_PLACES_DIRECTORY,
    });
  });

  app.get('/api/places/reverse', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng)) {
      res.status(400).json({ error: 'Numeric lat and lng query params are required' });
      return;
    }

    const olaAuth = await resolveOlaAccessToken();
    if (olaAuth.mode !== 'none' && (olaAuth.accessToken || olaAuth.apiKey)) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        const url =
          `https://api.olamaps.io/places/v1/reverse-geocode` +
          `?latlng=${lat},${lng}` +
          (olaAuth.apiKey ? `&api_key=${encodeURIComponent(olaAuth.apiKey)}` : '');
        const headers: Record<string, string> = {};
        if (olaAuth.accessToken) {
          headers.Authorization = `Bearer ${olaAuth.accessToken}`;
        }
        const olaRes = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timeout);

        if (olaRes.ok) {
          const json = (await olaRes.json()) as {
            results?: Array<{ name?: string; formatted_address?: string }>;
          };
          const first = json.results?.[0];
          if (first?.name || first?.formatted_address) {
            res.json({
              source: 'ola-maps',
              name: first.name || first.formatted_address?.split(',')[0] || 'Pinned Road',
              address: first.formatted_address || '',
              lat,
              lng,
            });
            return;
          }
        }
      } catch {
        // Fall through to Nominatim / coordinate fallback
      }
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`;
      const nomRes = await fetch(nomUrl, {
        headers: { 'User-Agent': 'AmbulanceEmergencyApp/1.0' },
        signal: controller.signal,
      });
      clearTimeout(timeout);

      if (nomRes.ok) {
        const data = (await nomRes.json()) as {
          name?: string;
          display_name?: string;
          address?: { road?: string; suburb?: string; city?: string };
        };
        const roadName =
          data.address?.road ||
          data.name ||
          data.display_name?.split(',')[0] ||
          `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`;
        res.json({
          source: 'nominatim',
          name: roadName,
          address: data.display_name || '',
          lat,
          lng,
        });
        return;
      }
    } catch {
      // Fall back to coordinate label
    }

    res.json({
      source: 'fallback',
      name: `Pinned (${lat.toFixed(4)}, ${lng.toFixed(4)})`,
      address: `${lat.toFixed(5)}, ${lng.toFixed(5)}`,
      lat,
      lng,
    });
  });

  app.get('/api/state', (_req, res) => {
    res.json(store.getSnapshot());
  });

  app.get('/api/analytics', (_req, res) => {
    res.json(store.getAnalytics());
  });

  app.post('/api/auth/driver-login', (req, res) => {
    const { vehicleNumber, pin } = (req.body ?? {}) as Partial<DriverLoginPayload>;
    if (!vehicleNumber || !pin) {
      res.status(400).json({ ok: false, error: 'vehicleNumber and pin are required' });
      return;
    }
    const result = store.authenticateDriver(vehicleNumber, pin);
    if (!result.ok) {
      res.status(401).json(result);
      return;
    }
    broadcastState();
    res.json(result);
  });

  app.get('/api/route', async (req, res) => {
    const fromLat = Number(req.query.fromLat);
    const fromLng = Number(req.query.fromLng);
    const toLat = Number(req.query.toLat);
    const toLng = Number(req.query.toLng);

    if ([fromLat, fromLng, toLat, toLng].some((v) => Number.isNaN(v))) {
      res.status(400).json({ error: 'fromLat, fromLng, toLat, toLng query params are required' });
      return;
    }

    const olaAuth = await resolveOlaAccessToken();

    if (olaAuth.mode !== 'none' && (olaAuth.accessToken || olaAuth.apiKey)) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 3000);
        const olaUrl =
          `https://api.olamaps.io/routing/v1/directions` +
          `?origin=${fromLat},${fromLng}&destination=${toLat},${toLng}` +
          (olaAuth.apiKey ? `&api_key=${encodeURIComponent(olaAuth.apiKey)}` : '');
        const headers: Record<string, string> = {
          'X-Request-Id': crypto.randomUUID(),
        };
        if (olaAuth.accessToken) {
          headers.Authorization = `Bearer ${olaAuth.accessToken}`;
        }
        const olaRes = await fetch(olaUrl, {
          method: 'POST',
          headers,
          signal: controller.signal,
        });
        clearTimeout(timeout);

        if (olaRes.ok) {
          const json = (await olaRes.json()) as {
            routes?: Array<{
              overview_polyline?: string | { points?: string };
              legs?: Array<{ distance?: number; duration?: number }>;
            }>;
          };
          const route = json.routes?.[0];
          const encoded =
            typeof route?.overview_polyline === 'string'
              ? route.overview_polyline
              : route?.overview_polyline?.points;
          if (encoded) {
            const points = decodeEncodedPolyline(encoded);
            if (points.length >= 2) {
              const distanceMeters = (route?.legs ?? []).reduce(
                (acc, leg) => acc + (leg.distance ?? 0),
                0
              );
              const durationSeconds = (route?.legs ?? []).reduce(
                (acc, leg) => acc + (leg.duration ?? 0),
                0
              );
              res.json({
                source: 'ola-maps',
                distanceMeters: Math.round(distanceMeters),
                durationSeconds: Math.round(durationSeconds),
                points,
              });
              return;
            }
          }
        }
      } catch {
        // Fall back to OSRM or direct interpolation when Ola Maps is unreachable.
      }
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      const osrmUrl =
        `https://router.project-osrm.org/route/v1/driving/${fromLng},${fromLat};${toLng},${toLat}` +
        `?overview=full&geometries=geojson`;
      const response = await fetch(osrmUrl, { signal: controller.signal });
      clearTimeout(timeout);

      if (response.ok) {
        const json = (await response.json()) as {
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates?: Array<[number, number]> };
          }>;
        };
        const route = json.routes?.[0];
        const coords = route?.geometry?.coordinates;
        if (coords && coords.length >= 2) {
          const points: RoutePoint[] = coords.map(([lng, lat]) => ({ lat, lng }));
          res.json({
            source: 'osrm',
            distanceMeters: Math.round(route.distance),
            durationSeconds: Math.round(route.duration),
            points,
          });
          return;
        }
      }
    } catch {
      // Fall back to direct corridor interpolation when offline or rate-limited.
    }

    res.json({
      source: 'fallback',
      points: buildInterpolatedRoute(
        { lat: fromLat, lng: fromLng },
        { lat: toLat, lng: toLng }
      ),
    });
  });

  app.get('/api/emergencies', (req, res) => {
    const status = req.query.status;
    const all = store.getSnapshot().emergencies;
    if (status === 'active' || status === 'resolved' || status === 'cancelled') {
      res.json(all.filter((e) => e.status === status));
      return;
    }
    res.json(all);
  });

  app.post('/api/emergencies/start', (req, res) => {
    const payload = req.body as StartEmergencyPayload;
    if (!payload?.ambulanceId || !payload?.location) {
      res.status(400).json({ error: 'ambulanceId and location are required' });
      return;
    }
    const incident = store.startEmergency(payload);
    io.emit(SOCKET_EVENTS.EMERGENCY_STARTED, incident);
    broadcastState();
    res.status(201).json(incident);
  });

  app.post('/api/emergencies/:id/location', (req, res) => {
    const payload: UpdateLocationPayload = {
      emergencyId: req.params.id,
      lat: req.body?.lat,
      lng: req.body?.lng,
      heading: req.body?.heading,
      speedKmh: req.body?.speedKmh,
      roadName: req.body?.roadName,
      plannedRoute: req.body?.plannedRoute,
    };
    if (typeof payload.lat !== 'number' || typeof payload.lng !== 'number') {
      res.status(400).json({ error: 'Numeric lat and lng are required' });
      return;
    }
    const updated = store.updateEmergencyLocation(payload);
    if (!updated) {
      res.status(404).json({ error: 'Active emergency not found' });
      return;
    }
    io.emit(SOCKET_EVENTS.EMERGENCY_UPDATED, updated);
    broadcastState();
    res.json(updated);
  });

  app.post('/api/emergencies/:id/end', (req, res) => {
    const status = req.body?.status === 'cancelled' ? 'cancelled' : 'resolved';
    const ended = store.endEmergency(req.params.id, status);
    if (!ended) {
      res.status(404).json({ error: 'Emergency not found' });
      return;
    }
    io.emit(SOCKET_EVENTS.EMERGENCY_ENDED, ended);
    broadcastState();
    res.json(ended);
  });

  app.post('/api/dispatches', (req, res) => {
    const payload = req.body as CreateDispatchPayload;
    if (!payload?.ambulanceId || !payload?.destination) {
      res.status(400).json({ error: 'ambulanceId and destination are required' });
      return;
    }
    const order = store.createDispatch(payload);
    if (!order) {
      res.status(404).json({ error: 'Ambulance unit not found' });
      return;
    }
    io.emit(SOCKET_EVENTS.DISPATCH_ASSIGNED, order);
    broadcastState();
    res.status(201).json(order);
  });

  app.post('/api/dispatches/:id/respond', (req, res) => {
    const action = req.body?.action;
    if (action !== 'accept' && action !== 'decline') {
      res.status(400).json({ error: 'action must be accept or decline' });
      return;
    }
    const result = store.respondToDispatch({
      dispatchId: req.params.id,
      action,
      location: req.body?.location,
      plannedRoute: req.body?.plannedRoute,
    });
    if (!result.dispatch) {
      res.status(404).json({ error: 'Pending dispatch not found' });
      return;
    }
    if (result.incident) {
      io.emit(SOCKET_EVENTS.EMERGENCY_STARTED, result.incident);
    }
    broadcastState();
    res.json(result);
  });

  app.post('/api/dispatches/:id/cancel', (req, res) => {
    const cancelled = store.cancelDispatch(req.params.id);
    if (!cancelled) {
      res.status(404).json({ error: 'Pending dispatch not found' });
      return;
    }
    broadcastState();
    res.json(cancelled);
  });

  app.patch('/api/settings', (req, res) => {
    cachedOlaToken = null;
    const updated = store.updateSettings(req.body as Partial<SystemSettings>);
    broadcastState();
    res.json(updated);
  });

  app.get('/api/siren/custom', (_req, res) => {
    const custom = store.getCustomSiren();
    if (!custom) {
      res.status(404).json({ error: 'No custom siren uploaded' });
      return;
    }
    res.setHeader('Content-Type', custom.mimeType || 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.setHeader('Content-Length', String(custom.data.byteLength));
    res.send(Buffer.from(custom.data));
  });

  app.post('/api/siren/upload', (req, res) => {
    const body = req.body as {
      fileName?: string;
      mimeType?: string;
      dataBase64?: string;
    };
    const rawBase64 = typeof body?.dataBase64 === 'string' ? body.dataBase64.trim() : '';
    const cleanedBase64 = rawBase64.includes(',')
      ? rawBase64.slice(rawBase64.indexOf(',') + 1)
      : rawBase64;
    if (!cleanedBase64) {
      res.status(400).json({ error: 'Audio dataBase64 is required' });
      return;
    }
    const bytes = Buffer.from(cleanedBase64, 'base64');
    const MAX_AUDIO_BYTES = 5 * 1024 * 1024;
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_AUDIO_BYTES) {
      res.status(400).json({
        error: 'Audio file must be between 1 byte and 5 MB',
      });
      return;
    }
    const safeMime =
      typeof body?.mimeType === 'string' && body.mimeType.startsWith('audio/')
        ? body.mimeType
        : 'audio/mpeg';
    const safeName =
      typeof body?.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 120)
        : 'custom-siren.mp3';

    const saved = store.saveCustomSiren(safeName, safeMime, bytes);
    broadcastState();
    res.status(201).json(saved.settings);
  });

  app.delete('/api/siren/custom', (_req, res) => {
    const updated = store.clearCustomSiren();
    broadcastState();
    res.json(updated);
  });

  app.post('/api/ambulances', (req, res) => {
    const body = req.body as AmbulanceUnit & { pin?: string };
    if (!body?.id || !body?.vehicleNumber || !body?.driverName) {
      res.status(400).json({ error: 'id, vehicleNumber, and driverName are required' });
      return;
    }
    const saved = store.upsertAmbulance(
      {
        id: body.id,
        vehicleNumber: body.vehicleNumber,
        driverName: body.driverName,
        phone: body.phone,
        status: body.status ?? 'available',
      },
      body.pin
    );
    broadcastState();
    res.status(201).json(saved);
  });

  io.on('connection', (socket) => {
    socket.emit(SOCKET_EVENTS.STATE_SYNC, store.getSnapshot());

    socket.on(SOCKET_EVENTS.DRIVER_START_EMERGENCY, (payload: StartEmergencyPayload, ack) => {
      if (!payload?.ambulanceId || !payload?.location) {
        ack?.({ ok: false, error: 'Invalid payload' });
        return;
      }
      const incident = store.startEmergency(payload);
      io.emit(SOCKET_EVENTS.EMERGENCY_STARTED, incident);
      broadcastState();
      ack?.({ ok: true, incident });
    });

    socket.on(SOCKET_EVENTS.DRIVER_UPDATE_LOCATION, (payload: UpdateLocationPayload) => {
      if (
        !payload?.emergencyId ||
        typeof payload.lat !== 'number' ||
        typeof payload.lng !== 'number'
      ) {
        return;
      }
      const updated = store.updateEmergencyLocation(payload);
      if (updated) {
        io.emit(SOCKET_EVENTS.EMERGENCY_UPDATED, updated);
        broadcastState();
      }
    });

    socket.on(
      SOCKET_EVENTS.DRIVER_END_EMERGENCY,
      (payload: { emergencyId: string; status?: 'resolved' | 'cancelled' }, ack) => {
        if (!payload?.emergencyId) {
          ack?.({ ok: false, error: 'emergencyId is required' });
          return;
        }
        const ended = store.endEmergency(payload.emergencyId, payload.status ?? 'resolved');
        if (ended) {
          io.emit(SOCKET_EVENTS.EMERGENCY_ENDED, ended);
          broadcastState();
          ack?.({ ok: true, incident: ended });
          return;
        }
        ack?.({ ok: false, error: 'Emergency not found' });
      }
    );

    socket.on(
      SOCKET_EVENTS.ADMIN_CREATE_DISPATCH,
      (payload: CreateDispatchPayload, ack) => {
        if (!payload?.ambulanceId || !payload?.destination) {
          ack?.({ ok: false, error: 'ambulanceId and destination are required' });
          return;
        }
        const order = store.createDispatch(payload);
        if (!order) {
          ack?.({ ok: false, error: 'Ambulance unit not found' });
          return;
        }
        io.emit(SOCKET_EVENTS.DISPATCH_ASSIGNED, order);
        broadcastState();
        ack?.({ ok: true, dispatch: order });
      }
    );

    socket.on(
      SOCKET_EVENTS.ADMIN_CANCEL_DISPATCH,
      (payload: { dispatchId: string }) => {
        if (!payload?.dispatchId) return;
        const cancelled = store.cancelDispatch(payload.dispatchId);
        if (cancelled) {
          broadcastState();
        }
      }
    );

    socket.on(
      SOCKET_EVENTS.DRIVER_RESPOND_DISPATCH,
      (payload: RespondDispatchPayload, ack) => {
        if (!payload?.dispatchId) {
          ack?.({ ok: false, error: 'dispatchId is required' });
          return;
        }
        const result = store.respondToDispatch(payload);
        if (!result.dispatch) {
          ack?.({ ok: false, error: 'Pending dispatch not found' });
          return;
        }
        if (result.incident) {
          io.emit(SOCKET_EVENTS.EMERGENCY_STARTED, result.incident);
        }
        broadcastState();
        ack?.({ ok: true, ...result });
      }
    );

    socket.on(SOCKET_EVENTS.PUBLIC_UPDATE_LOCATION, (payload: { lat: number; lng: number }) => {
      if (typeof payload?.lat === 'number' && typeof payload?.lng === 'number') {
        store.setPublicListenerLocation(socket.id, payload.lat, payload.lng);
        broadcastState();
      }
    });

    socket.on(SOCKET_EVENTS.ADMIN_UPDATE_SETTINGS, (payload: Partial<SystemSettings>) => {
      store.updateSettings(payload ?? {});
      broadcastState();
    });

    socket.on(
      SOCKET_EVENTS.ADMIN_RESOLVE_EMERGENCY,
      (payload: { emergencyId: string; status?: 'resolved' | 'cancelled' }) => {
        if (!payload?.emergencyId) return;
        const ended = store.endEmergency(payload.emergencyId, payload.status ?? 'resolved');
        if (ended) {
          io.emit(SOCKET_EVENTS.EMERGENCY_ENDED, ended);
          broadcastState();
        }
      }
    );

    socket.on('disconnect', () => {
      store.removePublicListener(socket.id);
      broadcastState();
    });
  });

  return { app, httpServer, io, broadcastState };
}
