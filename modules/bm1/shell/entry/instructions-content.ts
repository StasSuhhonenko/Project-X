/** The original tutorial pages, validated once at their JSON boundary.
 *
 * Each page is one reachable frame of the source Instructions scene. Its
 * controls come from the source edge table: Next on pages 1-11, Previous on
 * pages 2-12 and Main Menu on every page. Control bounds are logical stage
 * pixels (600 by 450). Each page also keeps its verbatim prose, so screen
 * readers get the same words the artwork draws. Authored spare frames 13-15
 * have no prose and no way in, so they are not part of this content. */
import { z } from 'zod';
import raw from './instructions-data.json';

/** The source graph from the Instructions entry reaches exactly this many pages. */
const REACHABLE_PAGE_COUNT = 12;

const bounds = z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() }).readonly();
const InstructionActionSchema = z.enum(['next', 'previous', 'menu']);
const InstructionControlSchema = z
  .object({
    scriptOffset: z.number().int().positive(),
    action: InstructionActionSchema,
    bounds: z.array(bounds).min(1).readonly(),
  })
  .readonly();
const InstructionPageSchema = z
  .object({
    page: z.number().int().positive(),
    asset: z.string().regex(/^instructions-[0-9]+\.svg$/),
    controls: z.array(InstructionControlSchema).readonly(),
    text: z
      .array(z.object({ sourceOffset: z.number().int().positive(), text: z.string().min(1) }).readonly())
      .min(1)
      .readonly(),
  })
  .readonly();

export const InstructionsContentSchema = z
  .object({
    sourceSha256: z.string().regex(/^[a-f0-9]{64}$/),
    streamSha256: z.string().regex(/^[a-f0-9]{64}$/),
    pages: z.array(InstructionPageSchema).readonly(),
  })
  .superRefine((content, context) => {
    const fail = (message: string) => context.addIssue({ code: 'custom', message });
    if (content.pages.length !== REACHABLE_PAGE_COUNT) fail(`Expected ${REACHABLE_PAGE_COUNT} tutorial pages`);
    if (!content.pages.every((page, index) => page.page === index + 1))
      fail('Tutorial pages must be numbered in order');
    if (new Set(content.pages.map(page => page.asset)).size !== content.pages.length)
      fail('Each tutorial page needs its own artwork');
    const last = content.pages.length;
    content.pages.forEach(({ page, controls }) => {
      const count = (action: InstructionAction) => controls.filter(control => control.action === action).length;
      if (count('menu') !== 1) fail(`Tutorial page ${page} needs exactly one Main Menu control`);
      if (count('next') !== (page < last ? 1 : 0)) fail(`Tutorial page ${page} has the wrong Next control`);
      if (count('previous') !== (page > 1 ? 1 : 0)) fail(`Tutorial page ${page} has the wrong Previous control`);
    });
  })
  .readonly();

export type InstructionAction = z.infer<typeof InstructionActionSchema>;
export type InstructionPage = z.infer<typeof InstructionPageSchema>;

export const instructionsContent = InstructionsContentSchema.parse(raw);
export const instructionPages = instructionsContent.pages;

export function instructionPage(page: number): InstructionPage {
  const found = instructionPages.find(candidate => candidate.page === page);
  if (!found) throw new Error(`Missing reviewed tutorial page ${page}`);
  return found;
}
