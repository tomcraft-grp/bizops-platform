// The short error code a broken screen shows (src/ui/ErrorBoundary.tsx): month-day, hour-minute, 4 letters.
import { describe, expect, it } from 'vitest';
import { errorCode } from '../../src/ui/ErrorBoundary';

describe('screen error code', () => {
  it('reads as E<month><day>-<hour><minute>-<4 letters>', () => {
    expect(errorCode(new Date(2026, 11, 3, 9, 5), () => 0)).toBe('E1203-0905-0000');
    expect(errorCode(new Date(2026, 0, 31, 23, 59), () => 0.999999)).toMatch(/^E0131-2359-[0-9A-Z]{4}$/);
  });
  it('two codes made at the same minute differ', () => {
    const d = new Date(2026, 11, 3, 9, 5);
    expect(errorCode(d, () => 0.1)).not.toBe(errorCode(d, () => 0.2));
  });
});
