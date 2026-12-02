/**
 * Example rule: raises a Cumulocity alarm when a device reports a battery
 * level below a threshold, and produces no output otherwise.
 *
 * Expected incoming payload: JSON, e.g. {"battery": 15}
 */
import type { DeviceMessage, DataPrepContext, CumulocityObject, Alarm } from '@c8y/dataprep-types';

interface BatteryPayload {
  battery?: number;
}

const LOW_BATTERY_THRESHOLD = 20;
const CRITICAL_BATTERY_THRESHOLD = 5;

export function onMessage(msg: DeviceMessage, context: DataPrepContext): CumulocityObject[] {
  const data: BatteryPayload = JSON.parse(new TextDecoder().decode(msg.payload));

  if (data.battery == null || data.battery >= LOW_BATTERY_THRESHOLD) {
    return [];
  }

  // Not taken from the topic or payload: a device could then send data as another
  if (!msg.clientID) throw new Error('Message has no client ID to identify the device');
  const deviceId = msg.clientID;
  const alarm: Alarm = {
    cumulocityType: 'alarm',
    externalSource: [{ externalId: deviceId, type: 'c8y_Serial' }],
    payload: {
      type: 'c8y_BatteryAlarm',
      text: `Battery level low: ${data.battery}%`,
      severity: data.battery < CRITICAL_BATTERY_THRESHOLD ? 'CRITICAL' : 'MAJOR',
      time: msg.time ?? new Date(),
    },
  };

  return [alarm];
}
