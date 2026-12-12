# Cosmos Outbound

An original space trading game in an angled Three.js view, built on the
Project-X engine with its own world model. The prototype supports travel between two systems and docked trading.

Simulation and controls start after the first rendered frame. If graphics fail,
Retry restores the view of the paused session. Moving focus away clears mouse
steering until the pointer moves again.

Saving records the docked state at the time of the request. A successful trade
during the write leaves unsaved changes. Save again to include them.

Run it from the repository root:

```powershell
npm run module -- cosmos-outbound dev
npm run module -- cosmos-outbound build
npm run module -- cosmos-outbound test
```
