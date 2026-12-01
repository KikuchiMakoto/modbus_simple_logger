/**
 * The AI register map on the wire, decided once per connect by the probe in
 * App.tsx (probeFloatRegisterMap). Not user-selectable.
 *
 * - 'i16t': int16 Input Registers from AI_START_REGISTER (every device)
 * - 'f32t': float32 ABCD Input Registers from AI_FLOAT_START_REGISTER
 *   (firmware that has that block)
 */
export type AiPrecision = 'i16t' | 'f32t';

/** How the register map is named on screen (status line, Application Info). */
export const AI_PRECISION_LABEL: Record<AiPrecision, string> = {
  i16t: 'Integer 16 bit',
  f32t: 'Float 32 bit',
};
