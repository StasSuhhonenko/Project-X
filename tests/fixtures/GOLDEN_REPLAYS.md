# World replays and combat benchmark

Run the demo and BM1 replays from the project root in PowerShell. Both run
400 simulation ticks through the app store. Each verifies a purchase, an actor
death and a completed trip before comparing the live world with its fixture.
The parse count covers session setup, commands and ticks. It is diagnostic.

```powershell
npx.cmd vitest run modules/demo/golden-replay.test.ts modules/bm1/tests/golden-replay.test.ts --disableConsoleIntercept
```

After reviewing an intentional world-state change, regenerate the fixtures and
review the JSON diff before committing. The same gameplay assertions apply
during regeneration.

```powershell
$env:UPDATE_GOLDEN_REPLAYS = '1'
try {
  npx.cmd vitest run modules/demo/golden-replay.test.ts modules/bm1/tests/golden-replay.test.ts
} finally {
  Remove-Item Env:UPDATE_GOLDEN_REPLAYS
}
```

The opt-in BM1 benchmark runs five identical 1,000-tick Vulcan combat bouts
with production semantics: development assertions and freezing are off.
Wall time covers the ticks only. A second run counts full-world schema parses
without adding spy overhead to the timing. There is no timing threshold.

```powershell
$env:RUN_COMBAT_TICK_BENCHMARK = '1'
try {
  npx.cmd vitest run modules/bm1/tests/combat-tick-benchmark.test.ts --disableConsoleIntercept
} finally {
  Remove-Item Env:RUN_COMBAT_TICK_BENCHMARK
}
```
