# Runs on the real competition servers

## Creative: Sith temple, `flat.oforge.com:25566`, plot 8 (X 176..303, Z -64..63)

`sith-competition-build.txt` – `npm run final:build` on an empty plot, bot `Sith_Lord`.

- Large Sith temple, 105,748 blocks, built by hand in **7m29s**.
- Builder's own count: every block in place after the repair pass (16 detail blocks needed it).
  No independent verify (verify.js has hung on that server before).
- The plot was empty, so no `/fill` was sent (the bot has no permission for it there).
- 5 server snap-backs, 0 stuck recoveries, 0 errors.

## PvP: `minecraft.oforge.com:25565`, bot `lookto_behind_u`, `--start now`, 15 min

`pvp-test1.txt` – hider before the fixes:
died after 216 s, unarmed, to a zombie and a spider (target switched between them every 0.5 s).
The server respawns dead players at once; the bot then rejoined after every death (fixed in 66f92b1).

`pvp-test2.txt` – hider with the fixes (one mob target, evade mobs while unarmed, night shelter):
survived the full 15 minutes at full health. Sheltered through the night (4:35–12:34),
stone sword at 13:01, hunt started on the 10-minute clock, killed `KiBotPvP3` at 14:50,
was chasing `KiBotSurvival` when the test ended.
Weak points: idle in the shelter instead of mining, opening run ended where there were no trees,
no iron or shield when hunting. Both tests predate the chat announcements.
