import type { EmergencyAnalytics, EmergencyIncident } from './types.ts';

export function computeEmergencyAnalytics(
  emergencies: EmergencyIncident[]
): EmergencyAnalytics {
  let activeCount = 0;
  let resolvedCount = 0;
  let cancelledCount = 0;
  let criticalCount = 0;
  let urgentCount = 0;
  let moderateCount = 0;
  let durationSumSeconds = 0;
  let durationSamples = 0;

  const vehicleMap = new Map<
    string,
    { vehicleNumber: string; total: number; criticalCount: number }
  >();

  for (const em of emergencies) {
    if (em.status === 'active') activeCount++;
    else if (em.status === 'resolved') resolvedCount++;
    else if (em.status === 'cancelled') cancelledCount++;

    if (em.severity === 'critical') criticalCount++;
    else if (em.severity === 'urgent') urgentCount++;
    else if (em.severity === 'moderate') moderateCount++;

    if (em.endedAt) {
      const startMs = Date.parse(em.startedAt);
      const endMs = Date.parse(em.endedAt);
      if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs >= startMs) {
        durationSumSeconds += (endMs - startMs) / 1000;
        durationSamples++;
      }
    }

    const entry = vehicleMap.get(em.vehicleNumber) ?? {
      vehicleNumber: em.vehicleNumber,
      total: 0,
      criticalCount: 0,
    };
    entry.total++;
    if (em.severity === 'critical') entry.criticalCount++;
    vehicleMap.set(em.vehicleNumber, entry);
  }

  const byVehicle = Array.from(vehicleMap.values()).sort(
    (a, b) => b.total - a.total
  );

  return {
    totalIncidents: emergencies.length,
    activeCount,
    resolvedCount,
    cancelledCount,
    criticalCount,
    urgentCount,
    moderateCount,
    averageDurationSeconds:
      durationSamples > 0 ? Math.round(durationSumSeconds / durationSamples) : null,
    byVehicle,
  };
}
