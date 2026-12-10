import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EmergencyStore } from './store.ts';
import { createRealtimeServer } from './app.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dataFile = path.resolve(__dirname, '../data/ambulance.db');

const portFlagIdx = process.argv.indexOf('--port');
const cliPort = portFlagIdx !== -1 ? Number(process.argv[portFlagIdx + 1]) : NaN;
const PORT =
  !Number.isNaN(cliPort) && cliPort > 0
    ? cliPort
    : Number(process.env.PORT ?? 4000);
const store = new EmergencyStore(dataFile);
const { httpServer, io, broadcastState } = createRealtimeServer(store);

setInterval(() => {
  const expired = store.pruneStaleEmergencies();
  if (expired.length > 0) {
    for (const incident of expired) {
      io.emit('emergency:ended', incident);
    }
    broadcastState();
  }
}, 15_000);

function getLanAddresses(): string[] {
  const nets = os.networkInterfaces();
  const addresses: string[] = [];
  for (const list of Object.values(nets)) {
    for (const net of list ?? []) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Ambulance Realtime Server listening on http://localhost:${PORT}`);
  const lanIps = getLanAddresses();
  for (const ip of lanIps) {
    console.log(`  LAN URL for Expo Go devices: http://${ip}:${PORT}`);
  }
});
