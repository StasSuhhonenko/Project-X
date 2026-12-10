/**
 * The module's published definition, `public/game/module.json`. It arrives over
 * the network, so it is validated here before anything uses it. The slice adds
 * its systems, stations and rails to this schema as they are built.
 */
import { z } from 'zod';

export const MODULE_ID = 'cosmos-outbound';

export const ModuleDefinitionSchema = z
  .object({
    id: z.literal(MODULE_ID),
    version: z.string().min(1),
    title: z.string().min(1),
  })
  .strict()
  .readonly();
export type ModuleDefinition = z.infer<typeof ModuleDefinitionSchema>;

export async function loadModuleDefinition(fetcher: typeof fetch = fetch): Promise<ModuleDefinition> {
  const response = await fetcher('/game/module.json');
  if (!response.ok) throw new Error(`Could not load game module: HTTP ${response.status}.`);
  return ModuleDefinitionSchema.parse(await response.json());
}
