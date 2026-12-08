import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { t } from '@kubition/application';
import {
  getWinterFacilityBanner,
  resolveFacilityActionButton,
} from '@kubition/plugin-renderer-2d';

const ROOT = path.resolve(__dirname, '..', '..');

describe('M51: Winter Facility Banners & Explicit Disabled Button Reasons', () => {
  it('returns ice-blue winter freeze banners for alco, farm, and unheated sleep in winter, and null in other seasons', () => {
    expect(getWinterFacilityBanner('alco', 'winter')).toBe(t('ui.winterAlcoBanner'));
    expect(getWinterFacilityBanner('alco', 'winter')).toContain('啤酒桶结冰了');
    expect(getWinterFacilityBanner('farm', 'winter')).toBe(t('ui.winterFarmBanner'));
    expect(getWinterFacilityBanner('farm', 'winter')).toContain('农作物将停止生长');
    expect(getWinterFacilityBanner('sleep', 'winter', { hasHeatedBed: false })).toContain('火炕');
    expect(getWinterFacilityBanner('sleep', 'winter', { hasHeatedBed: true })).toBeNull();

    expect(getWinterFacilityBanner('alco', 'summer')).toBeNull();
    expect(getWinterFacilityBanner('farm', 'spring')).toBeNull();
    expect(getWinterFacilityBanner('farm', 'autumn')).toBeNull();
  });

  it('resolves disabled button reasons by priority: winter freeze > slots full > missing materials', () => {
    // Alco in winter (even with open slots & materials) -> 冬季停酿
    expect(
      resolveFacilityActionButton({ facility: 'alco', season: 'winter', slotsUsed: 0, slotCap: 2, canExecute: false })
    ).toEqual({ enabled: false, label: '冬季停酿' });

    // Alco in summer with full slots -> 槽位已满
    expect(
      resolveFacilityActionButton({ facility: 'alco', season: 'summer', slotsUsed: 2, slotCap: 2, canExecute: false })
    ).toEqual({ enabled: false, label: '槽位已满' });

    // Alco in summer with open slots but missing materials -> 材料不足
    expect(
      resolveFacilityActionButton({ facility: 'alco', season: 'summer', slotsUsed: 0, slotCap: 2, canExecute: false })
    ).toEqual({ enabled: false, label: '材料不足' });

    // Alco actionable -> 酿造
    expect(
      resolveFacilityActionButton({ facility: 'alco', season: 'summer', slotsUsed: 0, slotCap: 2, canExecute: true })
    ).toEqual({ enabled: true, label: '酿造' });

    // Farm in winter -> 冬季停种
    expect(
      resolveFacilityActionButton({ facility: 'farm', season: 'winter', slotsUsed: 0, slotCap: 4, canExecute: false })
    ).toEqual({ enabled: false, label: '冬季停种' });

    // Farm in spring with full slots -> 槽位已满
    expect(
      resolveFacilityActionButton({ facility: 'farm', season: 'spring', slotsUsed: 4, slotCap: 4, canExecute: false })
    ).toEqual({ enabled: false, label: '槽位已满' });

    // Farm in spring missing materials -> 材料不足
    expect(
      resolveFacilityActionButton({ facility: 'farm', season: 'spring', slotsUsed: 1, slotCap: 4, canExecute: false })
    ).toEqual({ enabled: false, label: '材料不足' });
  });

  it('wires winter banners and resolveFacilityActionButton into Renderer2DView.tsx', () => {
    const src = fs.readFileSync(
      path.join(ROOT, 'packages', 'plugins', 'renderer-2d', 'src', 'hud', 'Renderer2DView.tsx'),
      'utf-8'
    );
    expect(src).toContain("getWinterFacilityBanner('alco', vm.clock.season)");
    expect(src).toContain("getWinterFacilityBanner('farm', vm.clock.season)");
    expect(src).toContain('resolveFacilityActionButton({');
  });
});
