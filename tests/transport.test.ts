import { describe, expect, test } from 'bun:test';
import { isAndroid, isDisconnectOf, selectTransport } from '../src/modbus/transport';

const WIN_CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36';

const nativeSerial = { kind: 'native' } as unknown as Serial;
const webUsb = { kind: 'webusb' } as unknown as Serial;

describe('selectTransport', () => {
  test('desktop with Web Serial uses it — regardless of window size or touch', () => {
    // The old heuristic sent touch PCs with a narrow window to WebUSB. The
    // choice must not read viewport or touch at all; nothing here provides them.
    const t = selectTransport({ userAgent: WIN_CHROME, serial: nativeSerial }, webUsb);
    expect(t).toEqual({ serial: nativeSerial, usesWebUsb: false, name: 'WebSerial' });
  });

  test('no Web Serial falls back to WebUSB', () => {
    const t = selectTransport({ userAgent: WIN_CHROME }, webUsb);
    expect(t).toEqual({ serial: webUsb, usesWebUsb: true, name: 'WebUSB' });
  });

  test('Android stays on WebUSB even when navigator.serial exists', () => {
    const t = selectTransport({ userAgent: ANDROID_CHROME, serial: nativeSerial }, webUsb);
    expect(t.usesWebUsb).toBe(true);
    expect(t.serial).toBe(webUsb);
    expect(t.name).toBe('WebUSB');
  });
});

describe('isAndroid', () => {
  test('UA-CH platform wins over the UA string', () => {
    expect(isAndroid({ userAgent: ANDROID_CHROME, userAgentData: { platform: 'Windows' } })).toBe(false);
    expect(isAndroid({ userAgent: WIN_CHROME, userAgentData: { platform: 'Android' } })).toBe(true);
  });

  test('falls back to the UA string without UA-CH', () => {
    expect(isAndroid({ userAgent: ANDROID_CHROME })).toBe(true);
    expect(isAndroid({ userAgent: WIN_CHROME })).toBe(false);
    expect(isAndroid({ userAgent: WIN_CHROME, userAgentData: {} })).toBe(false);
  });
});

describe('isDisconnectOf', () => {
  // Real Web Serial: a plain Event dispatched at the SerialPort, bubbling to
  // navigator.serial. Model the port as an EventTarget and read the event at
  // the root listener, where event.target is still the port.
  const root = new EventTarget();
  const fire = (port: EventTarget) => {
    let seen: Event | null = null;
    const listener = (e: Event) => { seen = e; };
    port.addEventListener('disconnect', listener);
    port.dispatchEvent(new Event('disconnect'));
    port.removeEventListener('disconnect', listener);
    return seen as unknown as Event;
  };
  const active = new EventTarget() as unknown as SerialPort;
  const other = new EventTarget() as unknown as SerialPort;

  test('unplugging the active port is ours', () => {
    expect(isDisconnectOf(fire(active as unknown as EventTarget), root, active)).toBe(true);
  });

  test('unplugging another permitted adapter is NOT ours (the event.port regression)', () => {
    expect(isDisconnectOf(fire(other as unknown as EventTarget), root, active)).toBe(false);
  });

  test('nothing connected: never ours', () => {
    expect(isDisconnectOf(fire(active as unknown as EventTarget), root, null)).toBe(false);
  });

  test('an event whose target is the root itself falls back to .port, then to "ours"', () => {
    const atRoot = (port?: SerialPort) => {
      let seen: Event | null = null;
      const listener = (e: Event) => { seen = e; };
      root.addEventListener('disconnect', listener);
      const ev = new Event('disconnect');
      if (port) Object.defineProperty(ev, 'port', { value: port });
      root.dispatchEvent(ev);
      root.removeEventListener('disconnect', listener);
      return seen as unknown as Event;
    };
    expect(isDisconnectOf(atRoot(other), root, active)).toBe(false);
    expect(isDisconnectOf(atRoot(active), root, active)).toBe(true);
    expect(isDisconnectOf(atRoot(), root, active)).toBe(true);
  });
});
