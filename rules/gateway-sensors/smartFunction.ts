/**
 * Example rule: records each sensor reading a gateway forwards as a measurement, and uses onDeviceCreate
 * to create the gateway and its sensors as its child devices.
 *
 * The first missing sensor's call returns the gateway and every sensor in the message, so the other
 * sensors need no call of their own. A gateway that already exists is reused, not created again.
 *
 * Expected incoming payload (JSON text), sent with the gateway's serial as the client ID:
 *   { "sensors": [{ "id": "s1", "temperature": 21.5 }, { "id": "s2", "temperature": 19 }] }
 *
 * A sensor's external ID is the gateway's client ID, a colon and the sensor's id (e.g. gw01:s1).
 */
import type { DeviceMessage, DataPrepContext, CumulocityObject, ExternalId, CreateDevice, CreateAsset, CreateGroup } from '@c8y/dataprep-types';

interface GatewayReadings {
  sensors: { id: string; temperature: number }[];
}

function readings(msg: DeviceMessage): GatewayReadings {
  return JSON.parse(new TextDecoder().decode(msg.payload));
}

function serial(id: string): ExternalId {
  return { type: 'c8y_Serial', externalId: id };
}

// Prefixed with the gateway's client ID so a gateway can't send data as another gateway's sensor
function sensorSerial(msg: DeviceMessage, sensor: { id: string }): ExternalId {
  if (typeof sensor.id !== 'string' || sensor.id === '') throw new Error('Sensor reading has no id');
  return serial(`${msg.clientID}:${sensor.id}`);
}

export function onMessage(msg: DeviceMessage, context: DataPrepContext): CumulocityObject[] {
  return readings(msg).sensors.map((sensor) => ({
    cumulocityType: 'measurement',
    externalSource: [sensorSerial(msg, sensor)],
    payload: { type: 'acme_Temperature', time: msg.time ?? new Date(), acme_Temperature: { T: { value: sensor.temperature, unit: 'C' } } },
  }));
}

export function onDeviceCreate(msg: DeviceMessage, externalId: ExternalId, context: DataPrepContext): (CreateDevice | CreateAsset | CreateGroup)[] {
  const gateway = serial(msg.clientID!); // always set on received messages
  return [
    { cumulocityType: 'device', externalSource: [gateway], payload: { name: `Gateway ${gateway.externalId}`, type: 'acme_Gateway' } },
    ...readings(msg).sensors.map((sensor): CreateDevice => ({
      cumulocityType: 'device',
      externalSource: [sensorSerial(msg, sensor)],
      payload: { name: `Sensor ${sensor.id}`, type: 'acme_TemperatureSensor' },
      parentDevice: gateway,
    })),
  ];
}
