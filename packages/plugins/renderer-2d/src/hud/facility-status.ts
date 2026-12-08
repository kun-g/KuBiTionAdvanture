import { t, type Season } from '@kubition/application';

export interface FacilityActionButtonState {
  readonly enabled: boolean;
  readonly label: string;
}

export function getWinterFacilityBanner(facility: 'farm' | 'alco' | 'sleep', season: Season, options?: { readonly hasHeatedBed?: boolean }): string | null {
  if (season !== 'winter') return null;
  if (facility === 'alco') return t('ui.winterAlcoBanner');
  if (facility === 'farm') return t('ui.winterFarmBanner');
  if (facility === 'sleep' && !options?.hasHeatedBed) return t('ui.winterSleepBanner');
  return null;
}

/**
 * Resolves exact action button label & disabled reason for Camp Facilities by priority:
 * 1. Winter season lock -> '冬季停酿' / '冬季停种'
 * 2. Slots full -> '槽位已满'
 * 3. Missing materials -> '材料不足'
 * 4. Actionable -> '酿造' / '播种' / '布设'
 */
export function resolveFacilityActionButton(params: {
  readonly facility: 'farm' | 'alco' | 'trap';
  readonly season: Season;
  readonly slotsUsed: number;
  readonly slotCap: number;
  readonly canExecute: boolean;
}): FacilityActionButtonState {
  if (params.canExecute) {
    return {
      enabled: true,
      label: params.facility === 'alco' ? '酿造' : params.facility === 'farm' ? '播种' : '布设',
    };
  }
  if (params.season === 'winter' && (params.facility === 'alco' || params.facility === 'farm')) {
    return {
      enabled: false,
      label: params.facility === 'alco' ? t('ui.btnWinterAlco') : t('ui.btnWinterFarm'),
    };
  }
  if (params.slotsUsed >= params.slotCap) {
    return { enabled: false, label: t('ui.btnSlotsFull') };
  }
  return { enabled: false, label: t('ui.btnMissingMaterials') };
}
