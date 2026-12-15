/** Presentation-only draft ownership. Resources are display ink and never enter
 * an identity intent, a save, or a simulation balance operation. */
import { z } from 'zod';
import { createStore } from 'zustand/vanilla';
import { devFreeze } from '@engine/simulation/dev-checks';
import { PlayerIdentityNamesSchema, type PlayerIdentityNames } from '@engine/simulation/model/player-identity';
import { HudFieldSchema } from '../hud/hud-content';
import raw from './editable-start-data.json';
import type { EntrySelection } from './entry-controller';

const content = z
  .object({
    fields: z.array(HudFieldSchema).length(4).readonly(),
    resources: z.record(z.string(), z.string()).readonly(),
    identityDefaults: PlayerIdentityNamesSchema,
  })
  .strict()
  .readonly()
  .parse(raw);
export const editableStartFields = content.fields;
const nameFields = PlayerIdentityNamesSchema.unwrap().shape;
export type EditableStartDraft = PlayerIdentityNames & { readonly resources: string };
export type EditableName = Exclude<keyof EditableStartDraft, 'resources'>;

/** New mounted entries use the reviewed fresh-empty binding policy. Static
 * authored Noname/Unnamed metadata is not the runtime default: Page3 resets the
 * variables to undefined and the authenticated candidate displays blank fields.
 * Typed names survive local menu/preview reconstruction, corroborated by actual
 * candidate keyboard/pointer evidence. Native Flash remains qualified. */
export function createEditableStartController() {
  const freshDraft = () => devFreeze({ ...content.identityDefaults, resources: '' });
  const store = createStore<EditableStartDraft>(freshDraft);
  return devFreeze({
    getSnapshot: store.getState,
    subscribe: (listener: () => void) => store.subscribe(listener),
    /** The source reset clears the three names; ordinary menu returns retain them. */
    reset: () => store.setState(freshDraft(), true),
    edit: (field: keyof EditableStartDraft, value: string) => {
      const current = store.getState();
      if (!Object.hasOwn(current, field) || typeof value !== 'string') return false;
      // Resource text can span lines. Identity names use the host's single-line rule.
      if (field !== 'resources' && !nameFields[field].safeParse(value).success) return false;
      store.setState(devFreeze({ ...current, [field]: value }), true);
      return true;
    },
    preview: (selection: EntrySelection) => {
      const resources = content.resources[selection];
      if (resources === undefined) throw new Error('Missing reviewed resource preview');
      store.setState(devFreeze({ ...store.getState(), resources }), true);
    },
    /** Copy only consumed identity. Resource edits cannot cross this boundary. */
    identity: () => {
      const { captainName, shipName, governmentName } = store.getState();
      return devFreeze({ captainName, shipName, governmentName });
    },
  });
}
