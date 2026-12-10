import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  calculateDistanceMeters,
  computeEmergencyAnalytics,
  DEFAULT_SETTINGS,
  type AmbulanceUnit,
  type CreateDispatchPayload,
  type DispatchOrder,
  type DriverLoginResponse,
  type EmergencyAnalytics,
  type EmergencyIncident,
  type PublicListenerInfo,
  type RespondDispatchPayload,
  type RoutePoint,
  type ServerStateSnapshot,
  type SirenPresetId,
  type StartEmergencyPayload,
  type SystemSettings,
  type UpdateLocationPayload,
} from '@ambulance/shared';

const VALID_SIREN_PRESETS = new Set<SirenPresetId>([
  'hilo',
  'wail',
  'yelp',
  'chime',
  'custom',
]);

function normalizeSirenPreset(value: unknown): SirenPresetId {
  return typeof value === 'string' && VALID_SIREN_PRESETS.has(value as SirenPresetId)
    ? (value as SirenPresetId)
    : 'hilo';
}

const DEFAULT_AMBULANCES: Array<AmbulanceUnit & { pin: string }> = [
  {
    id: 'amb-108',
    vehicleNumber: 'KA-01-AMB-108',
    driverName: 'Ravi Kumar',
    phone: '+91-98000-00108',
    status: 'available',
    pin: '1108',
  },
  {
    id: 'amb-112',
    vehicleNumber: 'KA-01-AMB-112',
    driverName: 'Anitha Nair',
    phone: '+91-98000-00112',
    status: 'available',
    pin: '1112',
  },
  {
    id: 'amb-204',
    vehicleNumber: 'KA-02-AMB-204',
    driverName: 'Suresh Babu',
    phone: '+91-98000-00204',
    status: 'available',
    pin: '2204',
  },
];

const MAX_ROUTE_HISTORY_POINTS = 120;

interface AmbulanceRow {
  id: string;
  vehicle_number: string;
  driver_name: string;
  phone: string | null;
  status: AmbulanceUnit['status'];
  pin: string;
}

interface EmergencyRow {
  id: string;
  ambulance_id: string;
  vehicle_number: string;
  driver_name: string;
  severity: EmergencyIncident['severity'];
  status: EmergencyIncident['status'];
  destination: string | null;
  destination_location_json: string | null;
  road_name: string | null;
  notes: string | null;
  patient_summary: string | null;
  dispatch_id: string | null;
  location_json: string;
  route_history_json: string;
  planned_route_json: string | null;
  started_at: string;
  ended_at: string | null;
}

interface DispatchRow {
  id: string;
  ambulance_id: string;
  vehicle_number: string;
  driver_name: string;
  severity: DispatchOrder['severity'];
  pickup_road: string | null;
  pickup_location_json: string | null;
  destination: string;
  destination_location_json: string | null;
  patient_summary: string | null;
  status: DispatchOrder['status'];
  created_at: string;
  responded_at: string | null;
  emergency_id: string | null;
}

interface SettingsRow {
  alert_radius_meters: number;
  critical_radius_meters: number;
  stale_timeout_seconds: number;
  siren_preset: string;
  custom_siren_url: string;
  custom_siren_name: string;
  ola_maps_api_key: string;
  ola_maps_client_id: string;
  ola_maps_client_secret: string;
}

interface CustomSirenRow {
  file_name: string;
  mime_type: string;
  audio_data: Uint8Array;
  updated_at: string;
}

function rowToAmbulance(row: AmbulanceRow): AmbulanceUnit {
  return {
    id: row.id,
    vehicleNumber: row.vehicle_number,
    driverName: row.driver_name,
    phone: row.phone ?? undefined,
    status: row.status,
  };
}

function rowToEmergency(row: EmergencyRow): EmergencyIncident {
  return {
    id: row.id,
    ambulanceId: row.ambulance_id,
    vehicleNumber: row.vehicle_number,
    driverName: row.driver_name,
    severity: row.severity,
    status: row.status,
    destination: row.destination ?? undefined,
    destinationLocation: row.destination_location_json
      ? JSON.parse(row.destination_location_json)
      : undefined,
    roadName: row.road_name ?? undefined,
    notes: row.notes ?? undefined,
    patientSummary: row.patient_summary ?? undefined,
    dispatchId: row.dispatch_id ?? undefined,
    location: JSON.parse(row.location_json),
    routeHistory: JSON.parse(row.route_history_json),
    plannedRoute: row.planned_route_json
      ? JSON.parse(row.planned_route_json)
      : undefined,
    startedAt: row.started_at,
    endedAt: row.ended_at ?? undefined,
  };
}

function rowToDispatch(row: DispatchRow): DispatchOrder {
  return {
    id: row.id,
    ambulanceId: row.ambulance_id,
    vehicleNumber: row.vehicle_number,
    driverName: row.driver_name,
    severity: row.severity,
    pickupRoad: row.pickup_road ?? undefined,
    pickupLocation: row.pickup_location_json
      ? JSON.parse(row.pickup_location_json)
      : undefined,
    destination: row.destination,
    destinationLocation: row.destination_location_json
      ? JSON.parse(row.destination_location_json)
      : undefined,
    patientSummary: row.patient_summary ?? undefined,
    status: row.status,
    createdAt: row.created_at,
    respondedAt: row.responded_at ?? undefined,
    emergencyId: row.emergency_id ?? undefined,
  };
}

export class EmergencyStore {
  private readonly db: DatabaseSync;
  private publicListeners: Map<string, PublicListenerInfo> = new Map();

  constructor(dbPath: string = ':memory:') {
    if (dbPath !== ':memory:') {
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    }
    this.db = new DatabaseSync(dbPath);
    this.initSchema();
  }

  private initSchema(): void {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS ambulances (
        id TEXT PRIMARY KEY,
        vehicle_number TEXT NOT NULL,
        driver_name TEXT NOT NULL,
        phone TEXT,
        status TEXT NOT NULL,
        pin TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS emergencies (
        id TEXT PRIMARY KEY,
        ambulance_id TEXT NOT NULL,
        vehicle_number TEXT NOT NULL,
        driver_name TEXT NOT NULL,
        severity TEXT NOT NULL,
        status TEXT NOT NULL,
        destination TEXT,
        destination_location_json TEXT,
        road_name TEXT,
        notes TEXT,
        patient_summary TEXT,
        dispatch_id TEXT,
        location_json TEXT NOT NULL,
        route_history_json TEXT NOT NULL,
        planned_route_json TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT
      );
      CREATE TABLE IF NOT EXISTS dispatches (
        id TEXT PRIMARY KEY,
        ambulance_id TEXT NOT NULL,
        vehicle_number TEXT NOT NULL,
        driver_name TEXT NOT NULL,
        severity TEXT NOT NULL,
        pickup_road TEXT,
        pickup_location_json TEXT,
        destination TEXT NOT NULL,
        destination_location_json TEXT,
        patient_summary TEXT,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        responded_at TEXT,
        emergency_id TEXT
      );
      CREATE TABLE IF NOT EXISTS settings (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        alert_radius_meters INTEGER NOT NULL,
        critical_radius_meters INTEGER NOT NULL,
        stale_timeout_seconds INTEGER NOT NULL,
        siren_preset TEXT NOT NULL DEFAULT 'hilo',
        custom_siren_url TEXT NOT NULL DEFAULT '',
        custom_siren_name TEXT NOT NULL DEFAULT '',
        ola_maps_api_key TEXT NOT NULL DEFAULT '',
        ola_maps_client_id TEXT NOT NULL DEFAULT '',
        ola_maps_client_secret TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS custom_siren (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        audio_data BLOB NOT NULL,
        updated_at TEXT NOT NULL
      );
    `);

    const settingsColumns = this.db
      .prepare(`PRAGMA table_info(settings)`)
      .all() as Array<{ name: string }>;
    if (!settingsColumns.some((c) => c.name === 'siren_preset')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN siren_preset TEXT NOT NULL DEFAULT 'hilo'`
      );
    }
    if (!settingsColumns.some((c) => c.name === 'custom_siren_url')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN custom_siren_url TEXT NOT NULL DEFAULT ''`
      );
    }
    if (!settingsColumns.some((c) => c.name === 'custom_siren_name')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN custom_siren_name TEXT NOT NULL DEFAULT ''`
      );
    }
    if (!settingsColumns.some((c) => c.name === 'ola_maps_api_key')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN ola_maps_api_key TEXT NOT NULL DEFAULT ''`
      );
    }
    if (!settingsColumns.some((c) => c.name === 'ola_maps_client_id')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN ola_maps_client_id TEXT NOT NULL DEFAULT ''`
      );
    }
    if (!settingsColumns.some((c) => c.name === 'ola_maps_client_secret')) {
      this.db.exec(
        `ALTER TABLE settings ADD COLUMN ola_maps_client_secret TEXT NOT NULL DEFAULT ''`
      );
    }

    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM ambulances')
      .get() as { cnt: number };
    if (countRow.cnt === 0) {
      const insertAmb = this.db.prepare(
        `INSERT OR IGNORE INTO ambulances (id, vehicle_number, driver_name, phone, status, pin)
         VALUES (?, ?, ?, ?, ?, ?)`
      );
      for (const amb of DEFAULT_AMBULANCES) {
        insertAmb.run(
          amb.id,
          amb.vehicleNumber,
          amb.driverName,
          amb.phone ?? null,
          amb.status,
          amb.pin
        );
      }
    }

    this.db
      .prepare(
        `INSERT OR IGNORE INTO settings (id, alert_radius_meters, critical_radius_meters, stale_timeout_seconds, siren_preset, custom_siren_url, custom_siren_name, ola_maps_api_key, ola_maps_client_id, ola_maps_client_secret)
         VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        DEFAULT_SETTINGS.alertRadiusMeters,
        DEFAULT_SETTINGS.criticalRadiusMeters,
        DEFAULT_SETTINGS.staleTimeoutSeconds,
        DEFAULT_SETTINGS.sirenPreset ?? 'hilo',
        DEFAULT_SETTINGS.customSirenUrl ?? '',
        DEFAULT_SETTINGS.customSirenName ?? '',
        process.env.OLA_MAPS_API_KEY ?? '',
        process.env.OLA_MAPS_CLIENT_ID ?? '',
        process.env.OLA_MAPS_CLIENT_SECRET ?? ''
      );
  }

  getOlaCredentials(): {
    apiKey: string;
    clientId: string;
    clientSecret: string;
  } {
    const row = this.db
      .prepare(
        'SELECT ola_maps_api_key, ola_maps_client_id, ola_maps_client_secret FROM settings WHERE id = 1'
      )
      .get() as Pick<
      SettingsRow,
      'ola_maps_api_key' | 'ola_maps_client_id' | 'ola_maps_client_secret'
    > | undefined;
    return {
      apiKey: row?.ola_maps_api_key || process.env.OLA_MAPS_API_KEY || '',
      clientId: row?.ola_maps_client_id || process.env.OLA_MAPS_CLIENT_ID || '',
      clientSecret:
        row?.ola_maps_client_secret || process.env.OLA_MAPS_CLIENT_SECRET || '',
    };
  }

  private getSettings(): SystemSettings {
    const row = this.db
      .prepare(
        'SELECT alert_radius_meters, critical_radius_meters, stale_timeout_seconds, siren_preset, custom_siren_url, custom_siren_name, ola_maps_api_key, ola_maps_client_id, ola_maps_client_secret FROM settings WHERE id = 1'
      )
      .get() as SettingsRow | undefined;
    if (!row) return { ...DEFAULT_SETTINGS };
    const clientSecret =
      row.ola_maps_client_secret || process.env.OLA_MAPS_CLIENT_SECRET || '';
    const customSirenUrl = row.custom_siren_url || '';
    const preset = normalizeSirenPreset(row.siren_preset);
    return {
      alertRadiusMeters: row.alert_radius_meters,
      criticalRadiusMeters: row.critical_radius_meters,
      staleTimeoutSeconds: row.stale_timeout_seconds,
      sirenPreset: preset === 'custom' && !customSirenUrl ? 'hilo' : preset,
      customSirenUrl,
      customSirenName: row.custom_siren_name || '',
      olaMapsApiKey: row.ola_maps_api_key || process.env.OLA_MAPS_API_KEY || '',
      olaMapsClientId:
        row.ola_maps_client_id || process.env.OLA_MAPS_CLIENT_ID || '',
      hasOlaClientSecret: Boolean(clientSecret),
    };
  }

  upsertAmbulance(unit: AmbulanceUnit, pin?: string): AmbulanceUnit {
    const existing = this.db
      .prepare('SELECT * FROM ambulances WHERE id = ?')
      .get(unit.id) as AmbulanceRow | undefined;

    const normalizedVehicle = unit.vehicleNumber.trim().toUpperCase();
    const resolvedPin =
      pin && pin.trim() ? pin.trim() : existing?.pin ?? '0000';

    this.db
      .prepare(
        `INSERT INTO ambulances (id, vehicle_number, driver_name, phone, status, pin)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           vehicle_number = excluded.vehicle_number,
           driver_name = excluded.driver_name,
           phone = excluded.phone,
           status = excluded.status,
           pin = excluded.pin`
      )
      .run(
        unit.id,
        normalizedVehicle,
        unit.driverName,
        unit.phone ?? existing?.phone ?? null,
        unit.status ?? existing?.status ?? 'available',
        resolvedPin
      );

    return {
      id: unit.id,
      vehicleNumber: normalizedVehicle,
      driverName: unit.driverName,
      phone: unit.phone ?? existing?.phone ?? undefined,
      status: unit.status ?? existing?.status ?? 'available',
    };
  }

  authenticateDriver(vehicleNumber: string, pin: string): DriverLoginResponse {
    const normalizedVehicle = vehicleNumber.trim().toUpperCase();
    const normalizedPin = pin.trim();
    const row = this.db
      .prepare('SELECT * FROM ambulances WHERE UPPER(vehicle_number) = ?')
      .get(normalizedVehicle) as AmbulanceRow | undefined;

    if (!row) {
      return { ok: false, error: 'Ambulance unit not found' };
    }

    if (row.pin !== normalizedPin) {
      return { ok: false, error: 'Invalid driver PIN' };
    }

    if (row.status === 'offline') {
      this.db
        .prepare('UPDATE ambulances SET status = ? WHERE id = ?')
        .run('available', row.id);
      row.status = 'available';
    }

    const token = crypto
      .createHash('sha256')
      .update(`${row.id}:${normalizedVehicle}:${Date.now()}`)
      .digest('hex')
      .slice(0, 32);

    return { ok: true, unit: rowToAmbulance(row), token };
  }

  createDispatch(payload: CreateDispatchPayload): DispatchOrder | null {
    const unitRow = this.db
      .prepare('SELECT * FROM ambulances WHERE id = ?')
      .get(payload.ambulanceId) as AmbulanceRow | undefined;
    if (!unitRow) return null;

    const order: DispatchOrder = {
      id: `dsp-${crypto.randomUUID().slice(0, 8)}`,
      ambulanceId: unitRow.id,
      vehicleNumber: unitRow.vehicle_number,
      driverName: unitRow.driver_name,
      severity: payload.severity,
      pickupRoad: payload.pickupRoad,
      pickupLocation: payload.pickupLocation,
      destination: payload.destination,
      destinationLocation: payload.destinationLocation,
      patientSummary: payload.patientSummary,
      status: 'pending',
      createdAt: new Date().toISOString(),
    };

    this.db
      .prepare(
        `INSERT INTO dispatches (
           id, ambulance_id, vehicle_number, driver_name, severity,
           pickup_road, pickup_location_json, destination, destination_location_json,
           patient_summary, status, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        order.id,
        order.ambulanceId,
        order.vehicleNumber,
        order.driverName,
        order.severity,
        order.pickupRoad ?? null,
        order.pickupLocation ? JSON.stringify(order.pickupLocation) : null,
        order.destination,
        order.destinationLocation
          ? JSON.stringify(order.destinationLocation)
          : null,
        order.patientSummary ?? null,
        order.status,
        order.createdAt
      );

    return order;
  }

  respondToDispatch(payload: RespondDispatchPayload): {
    dispatch: DispatchOrder | null;
    incident: EmergencyIncident | null;
  } {
    const row = this.db
      .prepare('SELECT * FROM dispatches WHERE id = ?')
      .get(payload.dispatchId) as DispatchRow | undefined;
    if (!row || row.status !== 'pending') {
      return { dispatch: null, incident: null };
    }

    const respondedAt = new Date().toISOString();

    if (payload.action === 'decline') {
      this.db
        .prepare(
          'UPDATE dispatches SET status = ?, responded_at = ? WHERE id = ?'
        )
        .run('declined', respondedAt, row.id);
      return {
        dispatch: { ...rowToDispatch(row), status: 'declined', respondedAt },
        incident: null,
      };
    }

    const order = rowToDispatch(row);
    const startLocation = payload.location ??
      order.pickupLocation ?? { lat: 12.9716, lng: 77.5946 };

    const incident = this.startEmergency({
      ambulanceId: order.ambulanceId,
      vehicleNumber: order.vehicleNumber,
      driverName: order.driverName,
      severity: order.severity,
      destination: order.destination,
      destinationLocation: order.destinationLocation,
      roadName: order.pickupRoad,
      patientSummary: order.patientSummary,
      dispatchId: order.id,
      plannedRoute: payload.plannedRoute,
      location: {
        lat: startLocation.lat,
        lng: startLocation.lng,
        heading: payload.location?.heading ?? null,
        speedKmh: payload.location?.speedKmh ?? 50,
      },
    });

    this.db
      .prepare(
        'UPDATE dispatches SET status = ?, responded_at = ?, emergency_id = ? WHERE id = ?'
      )
      .run('accepted', respondedAt, incident.id, row.id);

    return {
      dispatch: {
        ...order,
        status: 'accepted',
        respondedAt,
        emergencyId: incident.id,
      },
      incident,
    };
  }

  cancelDispatch(dispatchId: string): DispatchOrder | null {
    const row = this.db
      .prepare('SELECT * FROM dispatches WHERE id = ?')
      .get(dispatchId) as DispatchRow | undefined;
    if (!row || row.status !== 'pending') return null;
    const respondedAt = new Date().toISOString();
    this.db
      .prepare(
        'UPDATE dispatches SET status = ?, responded_at = ? WHERE id = ?'
      )
      .run('cancelled', respondedAt, dispatchId);
    return { ...rowToDispatch(row), status: 'cancelled', respondedAt };
  }

  startEmergency(payload: StartEmergencyPayload): EmergencyIncident {
    const now = new Date().toISOString();

    this.db
      .prepare(
        `UPDATE emergencies SET status = 'resolved', ended_at = ?
         WHERE ambulance_id = ? AND status = 'active'`
      )
      .run(now, payload.ambulanceId);

    this.upsertAmbulance({
      id: payload.ambulanceId,
      vehicleNumber: payload.vehicleNumber,
      driverName: payload.driverName,
      status: 'on_emergency',
    });

    const initialPoint: RoutePoint = {
      lat: payload.location.lat,
      lng: payload.location.lng,
      roadName: payload.roadName,
      recordedAt: now,
    };

    const incident: EmergencyIncident = {
      id: `em-${crypto.randomUUID().slice(0, 8)}`,
      ambulanceId: payload.ambulanceId,
      vehicleNumber: payload.vehicleNumber,
      driverName: payload.driverName,
      severity: payload.severity,
      status: 'active',
      destination: payload.destination,
      destinationLocation: payload.destinationLocation,
      roadName: payload.roadName,
      notes: payload.notes,
      patientSummary: payload.patientSummary,
      dispatchId: payload.dispatchId,
      location: {
        lat: payload.location.lat,
        lng: payload.location.lng,
        heading: payload.location.heading ?? null,
        speedKmh: payload.location.speedKmh ?? null,
        updatedAt: now,
      },
      routeHistory: [initialPoint],
      plannedRoute: payload.plannedRoute,
      startedAt: now,
    };

    this.db
      .prepare(
        `INSERT INTO emergencies (
           id, ambulance_id, vehicle_number, driver_name, severity, status,
           destination, destination_location_json, road_name, notes, patient_summary,
           dispatch_id, location_json, route_history_json, planned_route_json, started_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        incident.id,
        incident.ambulanceId,
        incident.vehicleNumber,
        incident.driverName,
        incident.severity,
        incident.status,
        incident.destination ?? null,
        incident.destinationLocation
          ? JSON.stringify(incident.destinationLocation)
          : null,
        incident.roadName ?? null,
        incident.notes ?? null,
        incident.patientSummary ?? null,
        incident.dispatchId ?? null,
        JSON.stringify(incident.location),
        JSON.stringify(incident.routeHistory),
        incident.plannedRoute ? JSON.stringify(incident.plannedRoute) : null,
        incident.startedAt
      );

    return incident;
  }

  updateEmergencyLocation(
    payload: UpdateLocationPayload
  ): EmergencyIncident | null {
    const row = this.db
      .prepare('SELECT * FROM emergencies WHERE id = ?')
      .get(payload.emergencyId) as EmergencyRow | undefined;
    if (!row || row.status !== 'active') {
      return null;
    }

    const incident = rowToEmergency(row);
    const now = new Date().toISOString();

    incident.location = {
      lat: payload.lat,
      lng: payload.lng,
      heading: payload.heading ?? incident.location.heading ?? null,
      speedKmh: payload.speedKmh ?? incident.location.speedKmh ?? null,
      updatedAt: now,
    };
    if (payload.roadName !== undefined) {
      incident.roadName = payload.roadName;
    }
    if (payload.plannedRoute !== undefined) {
      incident.plannedRoute = payload.plannedRoute;
    }

    const lastPoint = incident.routeHistory[incident.routeHistory.length - 1];
    const movedMeters = lastPoint
      ? calculateDistanceMeters(lastPoint, { lat: payload.lat, lng: payload.lng })
      : Infinity;

    if (movedMeters >= 5) {
      incident.routeHistory.push({
        lat: payload.lat,
        lng: payload.lng,
        roadName: payload.roadName,
        recordedAt: now,
      });
      if (incident.routeHistory.length > MAX_ROUTE_HISTORY_POINTS) {
        incident.routeHistory = incident.routeHistory.slice(
          -MAX_ROUTE_HISTORY_POINTS
        );
      }
    }

    this.db
      .prepare(
        `UPDATE emergencies
         SET location_json = ?, route_history_json = ?, road_name = ?, planned_route_json = ?
         WHERE id = ?`
      )
      .run(
        JSON.stringify(incident.location),
        JSON.stringify(incident.routeHistory),
        incident.roadName ?? null,
        incident.plannedRoute ? JSON.stringify(incident.plannedRoute) : null,
        incident.id
      );

    return incident;
  }

  endEmergency(
    emergencyId: string,
    status: 'resolved' | 'cancelled' = 'resolved'
  ): EmergencyIncident | null {
    const row = this.db
      .prepare('SELECT * FROM emergencies WHERE id = ?')
      .get(emergencyId) as EmergencyRow | undefined;
    if (!row) return null;

    const incident = rowToEmergency(row);
    if (incident.status === 'active') {
      incident.status = status;
      incident.endedAt = new Date().toISOString();
      this.db
        .prepare('UPDATE emergencies SET status = ?, ended_at = ? WHERE id = ?')
        .run(incident.status, incident.endedAt, incident.id);
    }

    if (incident.dispatchId) {
      this.db
        .prepare(
          `UPDATE dispatches SET status = ? WHERE id = ? AND status = 'accepted'`
        )
        .run(
          status === 'cancelled' ? 'cancelled' : 'completed',
          incident.dispatchId
        );
    }

    this.db
      .prepare(`UPDATE ambulances SET status = 'available' WHERE id = ?`)
      .run(incident.ambulanceId);

    return incident;
  }

  updateSettings(partial: Partial<SystemSettings>): SystemSettings {
    const current = this.getSettings();
    const creds = this.getOlaCredentials();
    const nextAlertRadius =
      typeof partial.alertRadiusMeters === 'number' &&
      partial.alertRadiusMeters >= 100
        ? Math.round(partial.alertRadiusMeters)
        : current.alertRadiusMeters;
    const nextCriticalRadius =
      typeof partial.criticalRadiusMeters === 'number' &&
      partial.criticalRadiusMeters >= 100
        ? Math.round(partial.criticalRadiusMeters)
        : current.criticalRadiusMeters;
    const nextTimeout =
      typeof partial.staleTimeoutSeconds === 'number' &&
      partial.staleTimeoutSeconds >= 15
        ? Math.round(partial.staleTimeoutSeconds)
        : current.staleTimeoutSeconds;
    const nextOlaKey =
      typeof partial.olaMapsApiKey === 'string'
        ? partial.olaMapsApiKey.trim()
        : creds.apiKey;
    const nextClientId =
      typeof partial.olaMapsClientId === 'string'
        ? partial.olaMapsClientId.trim()
        : creds.clientId;
    const nextClientSecret =
      typeof partial.olaMapsClientSecret === 'string' &&
      partial.olaMapsClientSecret.trim().length > 0
        ? partial.olaMapsClientSecret.trim()
        : creds.clientSecret;
    const nextCustomSirenUrl =
      typeof partial.customSirenUrl === 'string'
        ? partial.customSirenUrl.trim()
        : current.customSirenUrl ?? '';
    const nextCustomSirenName =
      typeof partial.customSirenName === 'string'
        ? partial.customSirenName.trim()
        : current.customSirenName ?? '';
    const candidatePreset =
      partial.sirenPreset !== undefined
        ? normalizeSirenPreset(partial.sirenPreset)
        : current.sirenPreset ?? 'hilo';
    const nextSirenPreset: SirenPresetId =
      candidatePreset === 'custom' && !nextCustomSirenUrl
        ? current.sirenPreset && current.sirenPreset !== 'custom'
          ? current.sirenPreset
          : 'hilo'
        : candidatePreset;

    const next: SystemSettings = {
      alertRadiusMeters: nextAlertRadius,
      criticalRadiusMeters: Math.max(nextCriticalRadius, nextAlertRadius),
      staleTimeoutSeconds: nextTimeout,
      sirenPreset: nextSirenPreset,
      customSirenUrl: nextCustomSirenUrl,
      customSirenName: nextCustomSirenName,
      olaMapsApiKey: nextOlaKey,
      olaMapsClientId: nextClientId,
      hasOlaClientSecret: Boolean(nextClientSecret),
    };

    this.db
      .prepare(
        `UPDATE settings
         SET alert_radius_meters = ?, critical_radius_meters = ?, stale_timeout_seconds = ?, siren_preset = ?, custom_siren_url = ?, custom_siren_name = ?, ola_maps_api_key = ?, ola_maps_client_id = ?, ola_maps_client_secret = ?
         WHERE id = 1`
      )
      .run(
        next.alertRadiusMeters,
        next.criticalRadiusMeters,
        next.staleTimeoutSeconds,
        next.sirenPreset ?? 'hilo',
        next.customSirenUrl ?? '',
        next.customSirenName ?? '',
        next.olaMapsApiKey ?? '',
        next.olaMapsClientId ?? '',
        nextClientSecret
      );

    return next;
  }

  saveCustomSiren(
    fileName: string,
    mimeType: string,
    data: Uint8Array
  ): { settings: SystemSettings; updatedAt: string } {
    const updatedAt = new Date().toISOString();
    const version = Date.now();
    this.db
      .prepare(
        `INSERT INTO custom_siren (id, file_name, mime_type, audio_data, updated_at)
         VALUES (1, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           file_name = excluded.file_name,
           mime_type = excluded.mime_type,
           audio_data = excluded.audio_data,
           updated_at = excluded.updated_at`
      )
      .run(fileName, mimeType, data, updatedAt);

    const settings = this.updateSettings({
      sirenPreset: 'custom',
      customSirenUrl: `/api/siren/custom?v=${version}`,
      customSirenName: fileName,
    });
    return { settings, updatedAt };
  }

  getCustomSiren(): {
    fileName: string;
    mimeType: string;
    data: Uint8Array;
    updatedAt: string;
  } | null {
    const row = this.db
      .prepare(
        'SELECT file_name, mime_type, audio_data, updated_at FROM custom_siren WHERE id = 1'
      )
      .get() as CustomSirenRow | undefined;
    if (!row) return null;
    return {
      fileName: row.file_name,
      mimeType: row.mime_type,
      data: row.audio_data,
      updatedAt: row.updated_at,
    };
  }

  clearCustomSiren(): SystemSettings {
    this.db.prepare('DELETE FROM custom_siren WHERE id = 1').run();
    const current = this.getSettings();
    return this.updateSettings({
      sirenPreset: current.sirenPreset === 'custom' ? 'hilo' : current.sirenPreset,
      customSirenUrl: '',
      customSirenName: '',
    });
  }

  setPublicListenerLocation(socketId: string, lat: number, lng: number): void {
    this.publicListeners.set(socketId, {
      id: socketId,
      lat,
      lng,
      updatedAt: new Date().toISOString(),
    });
  }

  removePublicListener(socketId: string): void {
    this.publicListeners.delete(socketId);
  }

  pruneStaleEmergencies(nowMs: number = Date.now()): EmergencyIncident[] {
    const settings = this.getSettings();
    const timeoutMs = settings.staleTimeoutSeconds * 1000;
    const activeRows = this.db
      .prepare(`SELECT * FROM emergencies WHERE status = 'active'`)
      .all() as unknown as EmergencyRow[];

    const expired: EmergencyIncident[] = [];
    for (const row of activeRows) {
      const incident = rowToEmergency(row);
      const updatedMs = Date.parse(incident.location.updatedAt);
      if (!Number.isNaN(updatedMs) && nowMs - updatedMs > timeoutMs) {
        const closed = this.endEmergency(incident.id, 'resolved');
        if (closed) expired.push(closed);
      }
    }
    return expired;
  }

  getAnalytics(): EmergencyAnalytics {
    const rows = this.db
      .prepare('SELECT * FROM emergencies ORDER BY started_at DESC')
      .all() as unknown as EmergencyRow[];
    return computeEmergencyAnalytics(rows.map(rowToEmergency));
  }

  getSnapshot(): ServerStateSnapshot {
    const emergencyRows = this.db
      .prepare('SELECT * FROM emergencies ORDER BY started_at DESC')
      .all() as unknown as EmergencyRow[];
    const ambulanceRows = this.db
      .prepare('SELECT * FROM ambulances ORDER BY vehicle_number ASC')
      .all() as unknown as AmbulanceRow[];
    const dispatchRows = this.db
      .prepare('SELECT * FROM dispatches ORDER BY created_at DESC')
      .all() as unknown as DispatchRow[];

    const publicListeners = Array.from(this.publicListeners.values());

    return {
      emergencies: emergencyRows.map(rowToEmergency),
      ambulances: ambulanceRows.map(rowToAmbulance),
      dispatches: dispatchRows.map(rowToDispatch),
      settings: this.getSettings(),
      publicListenersCount: publicListeners.length,
      publicListeners,
      serverTime: new Date().toISOString(),
    };
  }
}
