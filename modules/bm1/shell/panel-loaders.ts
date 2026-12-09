/** Literal imports keep hidden code/data out of initial gameplay. Resource
 * projection belongs beside each presentation, rather than in a global list.
 *
 * Each loader is a page-lifetime handle: `load()` deduplicates the import and
 * `current()` returns the module synchronously once it has resolved, so a panel
 * prepared ahead of time mounts in the same render as its first activation.
 * A failed import is forgotten, so the next `load()` is a fresh attempt. */
import { devFreeze } from '@engine/simulation/dev-checks';
import type { PanelModule } from './deferred-panel';

export interface PanelLoader<T> {
  readonly load: () => Promise<T>;
  readonly current: () => T | null;
}

export function createPanelLoader<T>(importer: () => Promise<T>): PanelLoader<T> {
  let pending: Promise<T> | null = null;
  let loaded: T | null = null;
  return devFreeze({
    load: () => {
      if (pending) return pending;
      pending = importer().then(
        module => {
          loaded = module;
          return module;
        },
        error => {
          pending = null;
          throw error;
        }
      );
      return pending;
    },
    current: () => loaded,
  });
}

const panel = <P>(importer: () => Promise<PanelModule<P>>) => createPanelLoader(importer);

export const contactPanel = panel(() =>
  import('../features/contact/ui/contact-presentation').then(module => ({
    Component: module.ContactPresentation,
    assets: module.contactPresentationAssets,
  }))
);
export const merchantPanel = panel(() =>
  import('../features/trade/ui/merchant-panel').then(module => ({
    Component: module.MerchantPanel,
    assets: module.merchantPanelAssets,
  }))
);
export const navigationPanels = panel(() =>
  import('../features/travel/ui/navigation-panels').then(module => ({
    Component: module.NavigationPanels,
    assets: module.navigationAssets,
  }))
);
export const repairPanel = panel(() =>
  import('../features/repair/ui/repair-presentation').then(module => ({
    Component: module.RepairPresentation,
    assets: module.repairPresentationAssets,
  }))
);
export const communicationPanel = panel(() =>
  import('../features/communication/ui/communication-presentation').then(module => ({
    Component: module.CommunicationPresentation,
    assets: module.communicationPresentationAssets,
  }))
);
export const cheatPanel = panel(() =>
  import('../features/cheats/ui/cheat-presentation').then(module => ({
    Component: module.CheatPresentation,
    assets: module.cheatPresentationAssets,
  }))
);
export const constructionPanel = panel(() =>
  import('../features/construction/ui/construction-presentation').then(module => ({
    Component: module.ConstructionPresentation,
    assets: module.constructionPresentationAssets,
  }))
);
export const fleetManagementPanel = panel(() =>
  import('../features/fleet/ui/management/fleet-management-presentation').then(module => ({
    Component: module.FleetManagementPresentation,
    assets: module.fleetManagementPresentationAssets,
  }))
);
export const shipyardPanel = panel(() =>
  import('../features/shipyard/ui/shipyard-preview').then(module => ({
    Component: module.ShipyardPreview,
    assets: module.shipyardPresentationAssets,
  }))
);
export const equipmentSalePanel = panel(() =>
  import('../features/equipment/ui/equipment-sale').then(module => ({
    Component: module.EquipmentSale,
    assets: module.equipmentSaleAssets,
  }))
);

/** Every panel a system can expose without further preparation. */
export const localPanels: readonly PanelLoader<unknown>[] = [
  contactPanel,
  merchantPanel,
  navigationPanels,
  repairPanel,
  communicationPanel,
  cheatPanel,
  constructionPanel,
  fleetManagementPanel,
  shipyardPanel,
  equipmentSalePanel,
];

/** The local asset projection, kept lazy beside the panels it reuses. */
export const localPreparation = createPanelLoader(() => import('./artwork/local-preparation'));
