// Which serial transport the app talks through, and whose 'disconnect' an event
// is. Kept out of App.tsx as pure functions so tests/transport.test.ts can pin
// both decisions — each of them shipped a bug that only showed on hardware.
import { webUsbSerial } from './webusbSerial';

/** The name recorded in the TSV header's `Transport` line. */
export type TransportName = 'WebSerial' | 'WebUSB';

export type Transport = {
  serial: Serial;
  /** True when going through the WebUSB CDC-ACM driver (src/modbus/webusbSerial.ts). */
  usesWebUsb: boolean;
  name: TransportName;
};

type NavigatorLike = {
  userAgent: string;
  userAgentData?: { platform?: string };
  serial?: Serial;
};

/** Android, by UA-CH platform when the browser offers it, else by the UA string. */
export function isAndroid(nav: NavigatorLike): boolean {
  if (nav.userAgentData?.platform) return nav.userAgentData.platform === 'Android';
  return /android/i.test(nav.userAgent);
}

/**
 * Transport by capability and OS, never by viewport: native Web Serial whenever
 * the browser has it, except on Android, which stays on the WebUSB CDC-ACM
 * driver it has always used (the path the Android setup is built and tested
 * on, whatever navigator.serial covers there).
 *
 * The old heuristic also counted "touch + window ≤ 768 px at load" as mobile,
 * which put Windows touch PCs (a Surface, a half-snapped PWA window) on WebUSB:
 * the device is bound to usbser.sys there, so claimInterface failed and Connect
 * broke — for the whole session, since the choice is made once at load.
 */
export function selectTransport(nav: NavigatorLike, webUsb: Serial = webUsbSerial as unknown as Serial): Transport {
  const usesWebUsb = isAndroid(nav) || !nav.serial;
  return {
    serial: usesWebUsb ? webUsb : (nav.serial as Serial),
    usesWebUsb,
    name: usesWebUsb ? 'WebUSB' : 'WebSerial',
  };
}

/**
 * Whether a Web Serial 'disconnect' event concerns `connectedPort`.
 *
 * The event is a plain Event fired at the SerialPort that went away and bubbled
 * to navigator.serial, so the port is `event.target` — there is no
 * `event.port`. Reading `.port` used to yield undefined, which skipped the
 * identity check: unplugging any OTHER permitted adapter ended the live run.
 * `.port` is still honoured if present; when the port cannot be determined at
 * all, the event is treated as ours (a missed real unplug is worse than an
 * extra disconnect).
 */
export function isDisconnectOf(event: Event, serialRoot: unknown, connectedPort: SerialPort | null | undefined): boolean {
  if (!connectedPort) return false;
  const target = event.target;
  const disconnectedPort = target && target !== serialRoot
    ? (target as unknown as SerialPort)
    : (event as { port?: SerialPort }).port;
  return !disconnectedPort || disconnectedPort === connectedPort;
}
