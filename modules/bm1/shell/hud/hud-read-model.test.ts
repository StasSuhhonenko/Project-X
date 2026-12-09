import { describe, expect, it } from 'vitest';
import { GameModuleSchema } from '@engine/content/schemas/game-module';
import type { GameHudView } from '@engine/ui/game-hud-view';
import moduleData from '../../public/game/module.json';
import { createHudReadModel } from './hud-read-model';

const definition = GameModuleSchema.parse(moduleData);
const hud = {
  playerDefinitionId: 6,
  systemId: 1,
  hull: 30,
  shields: 50,
  energy: 100,
  weaponDefinitionId: 1,
  cooldownRemainingFrames: 0,
  shotSequence: 0,
  resources: { latinum: 1500, deuranium: 0, antimatter: 5 },
  cargoUsed: 0,
  speedPerFrame: 0,
  flightMode: 'impulse',
  positionX: 0,
  positionY: 0,
  zoom: 1,
  noticeCode: null,
  noticeMessage: null,
  noticeSequence: null,
  repairing: false,
} satisfies GameHudView;
describe('live source HUD writers', () => {
  it('projects fresh Galor S100 against catalog S500, energy3000 and cargo600 without granting full shields', () => {
    const input = {
      ...hud,
      playerDefinitionId: 31,
      systemId: 50,
      hull: 450,
      shields: 100,
      energy: 3000,
      weaponDefinitionId: 3,
      resources: { latinum: 10000, deuranium: 500, antimatter: 15 },
    } satisfies GameHudView;
    const model = createHudReadModel(input, definition);
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 3000, maximum: 3000 });
    expect(model.gauges.cargobar.maximum).toBe(600);
    expect(model.masks.shieldsbar).toBe(80);
    expect(model.resources).toContain('150 days of fuel.');
  });
  it('uses the Hideki capacities, actual Polaron primary and source fuel-day receiver', () => {
    const input = {
      ...hud,
      playerDefinitionId: 16,
      systemId: 50,
      hull: 50,
      shields: 50,
      energy: 200,
      weaponDefinitionId: 3,
      resources: { latinum: 2100, deuranium: 0, antimatter: 10 },
    } satisfies GameHudView;
    const model = createHudReadModel(input, definition);
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 200, maximum: 200 });
    expect(model.gauges.cargobar.maximum).toBe(40);
    expect(model.resources).toContain('60 days of fuel.');
    expect(model.masks.energybar).toBe(0);
    expect(model.masks.weapon1bar).toBe(0);
    expect(input.weaponDefinitionId).toBe(3);
  });
  it('uses actual Romulan capacities and source primary without granting unsupported firing', () => {
    const input = {
      ...hud,
      playerDefinitionId: 29,
      systemId: 31,
      hull: 25,
      shields: 50,
      energy: 125,
      weaponDefinitionId: 7,
      resources: { latinum: 1800, deuranium: 0, antimatter: 2 },
    } satisfies GameHudView;
    const model = createHudReadModel(input, definition);
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 125, maximum: 125 });
    expect(model.gauges.cargobar.maximum).toBe(25);
    expect(model.masks.energybar).toBe(0);
    expect(input.weaponDefinitionId).toBe(7);
  });
  it('keeps the fresh unarmed Ferengi primary covered and uses actual E175 cargo and fuel capacities', () => {
    const input = {
      ...hud,
      playerDefinitionId: 18,
      systemId: 14,
      hull: 25,
      shields: 50,
      energy: 175,
      weaponDefinitionId: null,
      resources: { latinum: 2800, deuranium: 0, antimatter: 2 },
    } satisfies GameHudView;
    const model = createHudReadModel(input, definition);
    expect(model.gauges.energybar).toEqual({ label: 'Energy', current: 175, maximum: 175 });
    expect(model.gauges.cargobar.maximum).toBe(35);
    expect(model.resources).toContain('12 days of fuel.');
    expect(model.masks.weapon1bar).toBe(100);
    expect(model.masks.energybar).toBe(0);
    expect(input.weaponDefinitionId).toBeNull();
  });
  it('projects source resource/cargo writers and real durability masks without changing input', () => {
    const model = createHudReadModel(hud, definition);
    const vessel = definition.content.entityDefinitions.find(vessel => vessel.id === 6)!;
    if (vessel.category !== 'ship') throw new Error('Expected source ship fixture');
    expect(model.resources).toBe(
      `Latinum: 1500 bars\nDeuranium: 0 units\nMatter/Antimatter: 5 units\n   ${5 * 2 * vessel.fuelEfficiency} days of fuel.`
    );
    expect(model.masks.hullbar).toBe(0);
    expect(model.masks.shieldsbar).toBe(0);
    expect(model.masks.energybar).toBe(0);
    expect(model.masks.cargobar).toBe(100);
    expect(model.cargo).toContain('0% full');
    expect(hud.resources.antimatter).toBe(5);
    expect(Object.isFrozen(model.masks)).toBe(true);
  });
  it('retains valid source overscale rather than clamping and rejects absent definitions', () => {
    const model = createHudReadModel(
      { ...hud, energy: 101, resources: { ...hud.resources, antimatter: 1000 } },
      definition
    );
    expect(model.masks.energybar).toBeLessThan(0);
    expect(model.masks.fuelbar).toBeLessThan(0);
    expect(() => createHudReadModel({ ...hud, playerDefinitionId: 9999 }, definition)).toThrow(
      /definition is unavailable/
    );
  });
});
