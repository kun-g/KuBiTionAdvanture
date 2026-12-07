import type { DomainCatalogView } from '@kubition/domain';

export interface ContentCatalogPort extends DomainCatalogView {
  readonly id: string;
  readonly version: string;
  listItemIds(): readonly string[];
  listMonsterIds(): readonly string[];
  listMakeIds(): readonly string[];
  listScienceIds(): readonly string[];
}
