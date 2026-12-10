export type EmergencySeverity = 'critical' | 'urgent' | 'moderate';

export type EmergencyStatus = 'active' | 'resolved' | 'cancelled';

export type DispatchStatus =
  | 'pending'
  | 'accepted'
  | 'declined'
  | 'completed'
  | 'cancelled';

export interface RoutePoint {
  lat: number;
  lng: number;
  roadName?: string;
  recordedAt?: string;
}

export interface Coordinates {
  lat: number;
  lng: number;
  heading?: number | null;
  speedKmh?: number | null;
  updatedAt: string;
}

export interface AmbulanceUnit {
  id: string;
  vehicleNumber: string;
  driverName: string;
  phone?: string;
  status: 'available' | 'on_emergency' | 'offline';
}

export interface DispatchOrder {
  id: string;
  ambulanceId: string;
  vehicleNumber: string;
  driverName: string;
  severity: EmergencySeverity;
  pickupRoad?: string;
  pickupLocation?: { lat: number; lng: number };
  destination: string;
  destinationLocation?: { lat: number; lng: number };
  patientSummary?: string;
  status: DispatchStatus;
  createdAt: string;
  respondedAt?: string;
  emergencyId?: string;
}

export interface EmergencyIncident {
  id: string;
  ambulanceId: string;
  vehicleNumber: string;
  driverName: string;
  severity: EmergencySeverity;
  status: EmergencyStatus;
  destination?: string;
  destinationLocation?: { lat: number; lng: number };
  roadName?: string;
  notes?: string;
  patientSummary?: string;
  dispatchId?: string;
  location: Coordinates;
  routeHistory: RoutePoint[];
  plannedRoute?: RoutePoint[];
  startedAt: string;
  endedAt?: string;
}

export interface PublicListenerInfo {
  id: string;
  lat: number;
  lng: number;
  updatedAt: string;
}

export type SirenPresetId = 'hilo' | 'wail' | 'yelp' | 'chime' | 'custom';

export interface SirenPresetOption {
  id: Exclude<SirenPresetId, 'custom'>;
  label: string;
  description: string;
}

export const SIREN_PRESETS: readonly SirenPresetOption[] = [
  {
    id: 'hilo',
    label: 'Hi-Lo (Indian / EU Ambulance)',
    description: 'Classic alternating two-tone ambulance horn',
  },
  {
    id: 'wail',
    label: 'Wail (Classic Sweep)',
    description: 'Smooth rising and falling emergency siren sweep',
  },
  {
    id: 'yelp',
    label: 'Yelp (Fast Urgent)',
    description: 'Rapid pulsing urban intersection alert',
  },
  {
    id: 'chime',
    label: 'Urgent Chime (Soft Alert)',
    description: 'Triple-pulse attention chime for clear-road warning',
  },
] as const;

export interface SystemSettings {
  alertRadiusMeters: number;
  criticalRadiusMeters: number;
  staleTimeoutSeconds: number;
  sirenPreset?: SirenPresetId;
  customSirenUrl?: string;
  customSirenName?: string;
  olaMapsApiKey?: string;
  olaMapsClientId?: string;
  olaMapsClientSecret?: string;
  hasOlaClientSecret?: boolean;
}

export type CardinalDirection = 'N' | 'NE' | 'E' | 'SE' | 'S' | 'SW' | 'W' | 'NW';

export type AlertLevel = 'immediate' | 'approaching' | 'nearby';

export interface ProximityAlert {
  emergency: EmergencyIncident;
  distanceMeters: number;
  corridorDistanceMeters: number | null;
  onCorridor: boolean;
  etaSeconds: number | null;
  bearingDegrees: number;
  cardinalDirection: CardinalDirection;
  isWithinAlertRadius: boolean;
  alertLevel: AlertLevel;
}

export interface EmergencyAnalytics {
  totalIncidents: number;
  activeCount: number;
  resolvedCount: number;
  cancelledCount: number;
  criticalCount: number;
  urgentCount: number;
  moderateCount: number;
  averageDurationSeconds: number | null;
  byVehicle: Array<{
    vehicleNumber: string;
    total: number;
    criticalCount: number;
  }>;
}

export interface ServerStateSnapshot {
  emergencies: EmergencyIncident[];
  ambulances: AmbulanceUnit[];
  dispatches: DispatchOrder[];
  settings: SystemSettings;
  publicListenersCount: number;
  publicListeners: PublicListenerInfo[];
  serverTime: string;
}

export interface DriverLoginPayload {
  vehicleNumber: string;
  pin: string;
}

export interface DriverLoginResponse {
  ok: boolean;
  unit?: AmbulanceUnit;
  token?: string;
  error?: string;
}

export interface CreateDispatchPayload {
  ambulanceId: string;
  severity: EmergencySeverity;
  pickupRoad?: string;
  pickupLocation?: { lat: number; lng: number };
  destination: string;
  destinationLocation?: { lat: number; lng: number };
  patientSummary?: string;
}

export interface RespondDispatchPayload {
  dispatchId: string;
  action: 'accept' | 'decline';
  location?: {
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
  };
  plannedRoute?: RoutePoint[];
}

export interface StartEmergencyPayload {
  ambulanceId: string;
  vehicleNumber: string;
  driverName: string;
  severity: EmergencySeverity;
  destination?: string;
  destinationLocation?: { lat: number; lng: number };
  roadName?: string;
  notes?: string;
  patientSummary?: string;
  dispatchId?: string;
  plannedRoute?: RoutePoint[];
  location: {
    lat: number;
    lng: number;
    heading?: number | null;
    speedKmh?: number | null;
  };
}

export interface UpdateLocationPayload {
  emergencyId: string;
  lat: number;
  lng: number;
  heading?: number | null;
  speedKmh?: number | null;
  roadName?: string;
  plannedRoute?: RoutePoint[];
}

export const DEFAULT_SETTINGS: SystemSettings = {
  alertRadiusMeters: 1500,
  criticalRadiusMeters: 2500,
  staleTimeoutSeconds: 120,
  sirenPreset: 'hilo',
  customSirenUrl: '',
  customSirenName: '',
  olaMapsApiKey: '',
};

export const CORRIDOR_TOLERANCE_METERS = 180;

export const SOCKET_EVENTS = {
  DRIVER_START_EMERGENCY: 'driver:start_emergency',
  DRIVER_UPDATE_LOCATION: 'driver:update_location',
  DRIVER_END_EMERGENCY: 'driver:end_emergency',
  DRIVER_RESPOND_DISPATCH: 'driver:respond_dispatch',
  PUBLIC_UPDATE_LOCATION: 'public:update_location',
  ADMIN_UPDATE_SETTINGS: 'admin:update_settings',
  ADMIN_RESOLVE_EMERGENCY: 'admin:resolve_emergency',
  ADMIN_CREATE_DISPATCH: 'admin:create_dispatch',
  ADMIN_CANCEL_DISPATCH: 'admin:cancel_dispatch',
  STATE_SYNC: 'state:sync',
  EMERGENCY_STARTED: 'emergency:started',
  EMERGENCY_UPDATED: 'emergency:updated',
  EMERGENCY_ENDED: 'emergency:ended',
  DISPATCH_ASSIGNED: 'dispatch:assigned',
} as const;
