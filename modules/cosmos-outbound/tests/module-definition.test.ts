import { describe, expect, it } from 'vitest';
import { loadModuleDefinition } from '../module-definition';

const respond = (body: unknown) => async () => Response.json(body);

describe('module definition boundary', () => {
  it('accepts the published definition shape', async () => {
    const definition = await loadModuleDefinition(
      respond({ id: 'cosmos-outbound', version: '0.1.0', title: 'Cosmos Outbound' })
    );
    expect(definition.title).toBe('Cosmos Outbound');
  });

  it('rejects another module, unknown fields and HTTP failures', async () => {
    await expect(loadModuleDefinition(respond({ id: 'demo', version: '1', title: 'Demo' }))).rejects.toThrow();
    await expect(
      loadModuleDefinition(respond({ id: 'cosmos-outbound', version: '1', title: 'X', extra: true }))
    ).rejects.toThrow();
    await expect(loadModuleDefinition(async () => new Response('', { status: 404 }))).rejects.toThrow('HTTP 404');
  });
});
