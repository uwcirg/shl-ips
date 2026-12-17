import { describe, expect, it } from 'vitest';
import { unitKey, type DisplayUnit } from '$lib/stores/displayUnits';

const item = (tempId: string): any => ({ source: 's', rh: { tempId, resource: {} }, renderInfo: { mode: 'raw' } });

describe('unitKey', () => {
  it('keys a single unit by its resource', () => {
    const unit: DisplayUnit = { kind: 'single', item: item('t1') };

    expect(unitKey(unit)).toBe('single:t1');
  });

  it('keys a group by its grouper and its own key', () => {
    const unit: DisplayUnit = { kind: 'group', groupType: 'diagnosticReport', key: 'report:t1', members: [item('t1'), item('t2')], data: {} };

    expect(unitKey(unit)).toBe('diagnosticReport:report:t1');
  });

  it('keeps a single unit and a group around the same resource apart', () => {
    const single: DisplayUnit = { kind: 'single', item: item('t1') };
    const group: DisplayUnit = { kind: 'group', groupType: 'encounter', key: 't1', members: [item('t1'), item('t2')], data: {} };

    expect(unitKey(single)).not.toBe(unitKey(group));
  });
});
