import { describe, expect, it } from 'vitest';
import published from '../public/game/module.json';
import { GameContentSchema, loadModuleDefinition } from '../world/content-schema';

const respond = (body: unknown) => async () => Response.json(body);

describe('module definition boundary', () => {
  it('accepts the published definition shape', async () => {
    const definition = await loadModuleDefinition(respond(published));
    expect(definition.title).toBe('Cosmos Outbound');
  });

  it.each(['duplicate', 'station-count', 'pair', 'same-system', 'start', 'price', 'empty-rail'])(
    'rejects invalid %s content',
    fault => {
      const content = structuredClone(published);
      const first = content.systems[0]!;
      if (fault === 'duplicate') first.rails[0]!.stationIds[0] = first.stations[0]!.id;
      if (fault === 'station-count') first.rails[0]!.stationIds.pop();
      if (fault === 'pair') first.port.pairedPortId = 'absent';
      if (fault === 'same-system') first.port.pairedPortId = first.port.id;
      if (fault === 'start') content.start.stationId = content.systems[1]!.stations[0]!.id;
      if (fault === 'price') first.stations[0]!.sellPrice = first.stations[0]!.buyPrice + 1;
      if (fault === 'empty-rail') first.rails[0]!.end = { ...first.rails[0]!.start };
      expect(() => GameContentSchema.parse(content)).toThrow();
    }
  );

  it('rejects another module, unknown fields and HTTP failures', async () => {
    await expect(loadModuleDefinition(respond({ id: 'demo', version: '1', title: 'Demo' }))).rejects.toThrow();
    await expect(
      loadModuleDefinition(respond({ id: 'cosmos-outbound', version: '1', title: 'X', extra: true }))
    ).rejects.toThrow();
    await expect(loadModuleDefinition(async () => new Response('', { status: 404 }))).rejects.toThrow('HTTP 404');
  });
});
