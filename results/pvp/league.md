# PvP league

Generated 2026-12-05T13:39:24.313Z from results/pvp/rounds.jsonl by src/pvp/league.js.

## All rounds (80 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crit | 10 | 10 | 0 | 1.00 | 1.00 | 5 | 10 | 1.00 | 24 | 100%, 1 | 0%, - | - | 0 |
| hider | 6 | 3 | 2 | 0.81 | 2.33 | 638 | 3 | 0.50 | 28 | 67%, 177 | 0%, - | player x1 | 0 |
| reach55 | 19 | 15 | 0 | 0.79 | 1.21 | 6 | 15 | 0.79 | 28 | 53%, 1 | 0%, - | player x4 | 0 |
| shield | 18 | 14 | 0 | 0.78 | 1.22 | 7 | 14 | 0.78 | 25 | 100%, 1 | 100%, 1 | player x4 | 0 |
| h_never | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 0%, - | 0%, - | - | 0 |
| h_gearA | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 0%, - | 0%, - | - | 0 |
| h_t2 | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 30 | 100%, 177 | 0%, - | - | 0 |
| h_n3 | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 100%, 189 | 100%, 284 | - | 0 |
| iron_shield | 7 | 0 | 2 | 0.66 | 3.43 | 426 | 3 | 0.43 | 35 | 71%, 128 | 57%, 265 | player x3, mob:Skeleton x1, mob:Drowned x1 | 0 |
| reach45 | 16 | 10 | 0 | 0.63 | 1.38 | 5 | 10 | 0.63 | 24 | 100%, 1 | 0%, - | player x6 | 0 |
| runner | 7 | 0 | 3 | 0.59 | 3.93 | 300 | 2 | 0.29 | 45 | 86%, 120 | 0%, - | player x4 | 0 |
| opportunist | 7 | 0 | 1 | 0.55 | 4.36 | 141 | 3 | 0.43 | 29 | 71%, 72 | 14%, 434 | player x6 | 0 |
| strafe | 10 | 5 | 0 | 0.50 | 1.50 | 5 | 5 | 0.50 | 22 | 100%, 1 | 0%, - | player x5 | 0 |
| sword_rush | 10 | 0 | 0 | 0.46 | 5.00 | 78 | 15 | 1.50 | 67 | 50%, 76 | 0%, - | player x9, mob:Drowned x1 | 0 |
| fists | 10 | 0 | 0 | 0.31 | 6.00 | 29 | 10 | 1.00 | 33 | 0%, - | 0%, - | player x10 | 0 |
| reach35 | 35 | 10 | 0 | 0.29 | 1.71 | 5 | 10 | 0.29 | 24 | 74%, 1 | 0%, - | player x25 | 0 |
| plain | 20 | 5 | 0 | 0.25 | 1.75 | 4 | 5 | 0.25 | 20 | 100%, 1 | 0%, - | player x15 | 0 |
| noshield | 18 | 4 | 0 | 0.22 | 1.78 | 6 | 4 | 0.22 | 12 | 100%, 1 | 100%, 1 | player x14 | 0 |
| wood_rush | 7 | 0 | 0 | 0.13 | 7.29 | 22 | 4 | 0.57 | 39 | 14%, 108 | 0%, - | player x7 | 0 |

Hide-then-hunt entries. "hunts" = rounds in which the trigger fired; contact = first enemy in sight after that; draws are split into "still hiding at the cap" and "hunting at the cap, opponent not found/not beaten".

| entry | rounds | wins | hunts | median hunt start s | contact (n, median s after hunt) | first kill (n, median s after hunt) | kills after hunt | died hunting | died hiding | draw: still hiding | draw: hunting | iron sword (rate, s) | shield rate | armour rate |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| hider | 6 | 3 | 0 | - | 0, - | 0, - | 0 | - | player:fists x1 | 2 | 0 | 17%, 667 | 0% | 0% |
| h_never | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 0% | 0% |
| h_gearA | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 0% | 0% |
| h_t2 | 1 | 0 | 1 | 177 | 1, 0 | 0, - | 0 | - | - | 0 | 1 | 0%, - | 0% | 0% |
| h_n3 | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 100% | 0% |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | crit | hider | reach55 | shield | h_never | h_gearA | h_t2 | h_n3 | iron_shield | reach45 | runner | opportunist | strafe | sword_rush | fists | reach35 | plain | noshield | wood_rush |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **crit** | . | - | - | - | - | - | - | - | - | - | - | - | - | - | - | - | 100% (10) k10 | - | - |
| **hider** | - | . | - | - | - | - | - | - | 83% (6) k1 | - | 67% (6) k0 | 83% (6) k1 | - | 89% (9) k1 | 78% (9) k0 | - | - | - | 83% (6) k0 |
| **reach55** | - | - | . | - | - | - | - | - | - | - | - | - | - | - | - | 79% (19) k15 | - | - | - |
| **shield** | - | - | - | . | - | - | - | - | - | - | - | - | - | - | - | - | - | 78% (18) k14 | - |
| **h_never** | - | - | - | - | . | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | - | 50% (1) k0 | 100% (1) k0 | - | 100% (1) k0 | 100% (1) k0 | - | - | - | 100% (1) k0 |
| **h_gearA** | - | - | - | - | 50% (1) k0 | . | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | - | 50% (1) k0 | 100% (1) k0 | - | 100% (1) k0 | 100% (1) k0 | - | - | - | 100% (1) k0 |
| **h_t2** | - | - | - | - | 50% (1) k0 | 50% (1) k0 | . | 50% (1) k0 | 50% (1) k0 | - | 50% (1) k0 | 100% (1) k0 | - | 100% (1) k0 | 100% (1) k0 | - | - | - | 100% (1) k0 |
| **h_n3** | - | - | - | - | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | . | 50% (1) k0 | - | 50% (1) k0 | 100% (1) k0 | - | 100% (1) k0 | 100% (1) k0 | - | - | - | 100% (1) k0 |
| **iron_shield** | - | 17% (6) k0 | - | - | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | . | - | 64% (7) k1 | 64% (7) k1 | - | 70% (10) k0 | 80% (10) k1 | - | - | - | 100% (7) k0 |
| **reach45** | - | - | - | - | - | - | - | - | - | . | - | - | - | - | - | 63% (16) k10 | - | - | - |
| **runner** | - | 33% (6) k0 | - | - | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 36% (7) k0 | - | . | 57% (7) k0 | - | 60% (10) k1 | 80% (10) k0 | - | - | - | 86% (7) k1 |
| **opportunist** | - | 17% (6) k0 | - | - | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 36% (7) k1 | - | 43% (7) k0 | . | - | 70% (10) k2 | 80% (10) k0 | - | - | - | 86% (7) k0 |
| **strafe** | - | - | - | - | - | - | - | - | - | - | - | - | . | - | - | - | 50% (10) k5 | - | - |
| **sword_rush** | - | 11% (9) k0 | - | - | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 30% (10) k0 | - | 40% (10) k2 | 30% (10) k2 | - | . | 69% (13) k6 | - | - | - | 90% (10) k3 |
| **fists** | - | 22% (9) k1 | - | - | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 20% (10) k1 | - | 20% (10) k1 | 20% (10) k1 | - | 31% (13) k2 | . | - | - | - | 70% (10) k3 |
| **reach35** | - | - | 21% (19) k4 | - | - | - | - | - | - | 38% (16) k6 | - | - | - | - | - | . | - | - | - |
| **plain** | 0% (10) k0 | - | - | - | - | - | - | - | - | - | - | - | 50% (10) k5 | - | - | - | . | - | - |
| **noshield** | - | - | - | 22% (18) k4 | - | - | - | - | - | - | - | - | - | - | - | - | - | . | - |
| **wood_rush** | - | 17% (6) k0 | - | - | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (7) k0 | - | 14% (7) k0 | 14% (7) k1 | - | 10% (10) k1 | 30% (10) k2 | - | - | - | . |

## Tag smoke2 (1 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| h_never | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 0%, - | 0%, - | - | 0 |
| h_gearA | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 0%, - | 0%, - | - | 0 |
| h_t2 | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 30 | 100%, 177 | 0%, - | - | 0 |
| h_n3 | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 100%, 189 | 100%, 284 | - | 0 |
| runner | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 1 | 1.00 | 17 | 100%, 138 | 0%, - | - | 0 |
| iron_shield | 1 | 0 | 1 | 0.72 | 3.50 | 300 | 0 | 0.00 | 0 | 100%, 122 | 0%, - | - | 0 |
| wood_rush | 1 | 0 | 0 | 0.33 | 7.00 | 249 | 3 | 3.00 | 83 | 100%, 108 | 0%, - | player x1 | 0 |
| opportunist | 1 | 0 | 0 | 0.22 | 8.00 | 104 | 0 | 0.00 | 21 | 100%, 59 | 0%, - | player x1 | 0 |
| fists | 1 | 0 | 0 | 0.11 | 9.00 | 22 | 0 | 0.00 | 30 | 0%, - | 0%, - | player x1 | 0 |
| sword_rush | 1 | 0 | 0 | 0.00 | 10.00 | 21 | 0 | 0.00 | 34 | 0%, - | 0%, - | player x1 | 0 |

Hide-then-hunt entries. "hunts" = rounds in which the trigger fired; contact = first enemy in sight after that; draws are split into "still hiding at the cap" and "hunting at the cap, opponent not found/not beaten".

| entry | rounds | wins | hunts | median hunt start s | contact (n, median s after hunt) | first kill (n, median s after hunt) | kills after hunt | died hunting | died hiding | draw: still hiding | draw: hunting | iron sword (rate, s) | shield rate | armour rate |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| h_never | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 0% | 0% |
| h_gearA | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 0% | 0% |
| h_t2 | 1 | 0 | 1 | 177 | 1, 0 | 0, - | 0 | - | - | 0 | 1 | 0%, - | 0% | 0% |
| h_n3 | 1 | 0 | 0 | - | 0, - | 0, - | 0 | - | - | 1 | 0 | 0%, - | 100% | 0% |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | h_never | h_gearA | h_t2 | h_n3 | runner | iron_shield | wood_rush | opportunist | fists | sword_rush |
|---|---|---|---|---|---|---|---|---|---|---|
| **h_never** | . | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **h_gearA** | 50% (1) k0 | . | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **h_t2** | 50% (1) k0 | 50% (1) k0 | . | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **h_n3** | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | . | 50% (1) k0 | 50% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **runner** | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | . | 50% (1) k0 | 100% (1) k1 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **iron_shield** | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | 50% (1) k0 | . | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 | 100% (1) k0 |
| **wood_rush** | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | . | 100% (1) k1 | 100% (1) k1 | 100% (1) k1 |
| **opportunist** | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | . | 100% (1) k0 | 100% (1) k0 |
| **fists** | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | . | 100% (1) k0 |
| **sword_rush** | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | 0% (1) k0 | . |

## Tag duel-reach55-fist (9 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reach55 | 9 | 7 | 0 | 0.78 | 1.22 | 25 | 7 | 0.78 | 34 | 0%, - | 0%, - | player x2 | 0 |
| reach35 | 9 | 2 | 0 | 0.22 | 1.78 | 23 | 2 | 0.22 | 33 | 0%, - | 0%, - | player x7 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | reach55 | reach35 |
|---|---|---|
| **reach55** | . | 78% (9) k7 |
| **reach35** | 22% (9) k2 | . |

## Tag duel-crit (10 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| crit | 10 | 10 | 0 | 1.00 | 1.00 | 5 | 10 | 1.00 | 24 | 100%, 1 | 0%, - | - | 0 |
| plain | 10 | 0 | 0 | 0.00 | 2.00 | 3 | 0 | 0.00 | 18 | 100%, 1 | 0%, - | player x10 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | crit | plain |
|---|---|---|
| **crit** | . | 100% (10) k10 |
| **plain** | 0% (10) k0 | . |

## Tag duel-shield-hold (10 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| shield | 10 | 10 | 0 | 1.00 | 1.00 | 7 | 10 | 1.00 | 26 | 100%, 1 | 100%, 1 | - | 0 |
| noshield | 10 | 0 | 0 | 0.00 | 2.00 | 6 | 0 | 0.00 | 1 | 100%, 1 | 100%, 1 | player x10 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | shield | noshield |
|---|---|---|
| **shield** | . | 100% (10) k10 |
| **noshield** | 0% (10) k0 | . |

## Tag duel-strafe (10 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| plain | 10 | 5 | 0 | 0.50 | 1.50 | 5 | 5 | 0.50 | 23 | 100%, 1 | 0%, - | player x5 | 0 |
| strafe | 10 | 5 | 0 | 0.50 | 1.50 | 5 | 5 | 0.50 | 22 | 100%, 1 | 0%, - | player x5 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | plain | strafe |
|---|---|---|
| **plain** | . | 50% (10) k5 |
| **strafe** | 50% (10) k5 | . |

## Tag duel-reach55 (10 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reach55 | 10 | 8 | 0 | 0.80 | 1.20 | 6 | 8 | 0.80 | 23 | 100%, 1 | 0%, - | player x2 | 0 |
| reach35 | 10 | 2 | 0 | 0.20 | 1.80 | 4 | 2 | 0.20 | 20 | 100%, 1 | 0%, - | player x8 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | reach55 | reach35 |
|---|---|---|
| **reach55** | . | 80% (10) k8 |
| **reach35** | 20% (10) k2 | . |

## Tag duel-reach45 (10 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reach45 | 10 | 6 | 0 | 0.60 | 1.40 | 6 | 6 | 0.60 | 24 | 100%, 1 | 0%, - | player x4 | 0 |
| reach35 | 10 | 4 | 0 | 0.40 | 1.60 | 5 | 4 | 0.40 | 22 | 100%, 1 | 0%, - | player x6 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | reach45 | reach35 |
|---|---|---|
| **reach45** | . | 60% (10) k6 |
| **reach35** | 40% (10) k4 | . |

## Tag duel-shield (8 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| noshield | 8 | 4 | 0 | 0.50 | 1.50 | 6 | 4 | 0.50 | 26 | 100%, 1 | 100%, 1 | player x4 | 0 |
| shield | 8 | 4 | 0 | 0.50 | 1.50 | 6 | 4 | 0.50 | 24 | 100%, 1 | 100%, 1 | player x4 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | noshield | shield |
|---|---|---|
| **noshield** | . | 50% (8) k4 |
| **shield** | 50% (8) k4 | . |

## Tag pilot3 (6 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| hider | 6 | 3 | 2 | 0.81 | 2.33 | 638 | 3 | 0.50 | 28 | 67%, 177 | 0%, - | player x1 | 0 |
| iron_shield | 6 | 0 | 1 | 0.65 | 3.42 | 545 | 3 | 0.50 | 41 | 67%, 134 | 67%, 265 | player x3, mob:Skeleton x1, mob:Drowned x1 | 0 |
| opportunist | 6 | 0 | 1 | 0.61 | 3.75 | 352 | 3 | 0.50 | 31 | 67%, 75 | 17%, 434 | player x5 | 0 |
| runner | 6 | 0 | 2 | 0.57 | 4.00 | 360 | 1 | 0.17 | 49 | 83%, 112 | 0%, - | player x4 | 0 |
| sword_rush | 9 | 0 | 0 | 0.51 | 4.44 | 98 | 15 | 1.67 | 71 | 56%, 76 | 0%, - | player x8, mob:Drowned x1 | 0 |
| fists | 9 | 0 | 0 | 0.33 | 5.67 | 30 | 10 | 1.11 | 34 | 0%, - | 0%, - | player x9 | 0 |
| wood_rush | 6 | 0 | 0 | 0.10 | 7.33 | 22 | 1 | 0.17 | 32 | 0%, - | 0%, - | player x6 | 0 |

Hide-then-hunt entries. "hunts" = rounds in which the trigger fired; contact = first enemy in sight after that; draws are split into "still hiding at the cap" and "hunting at the cap, opponent not found/not beaten".

| entry | rounds | wins | hunts | median hunt start s | contact (n, median s after hunt) | first kill (n, median s after hunt) | kills after hunt | died hunting | died hiding | draw: still hiding | draw: hunting | iron sword (rate, s) | shield rate | armour rate |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| hider | 6 | 3 | 0 | - | 0, - | 0, - | 0 | - | player:fists x1 | 2 | 0 | 17%, 667 | 0% | 0% |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | hider | iron_shield | opportunist | runner | sword_rush | fists | wood_rush |
|---|---|---|---|---|---|---|---|
| **hider** | . | 83% (6) k1 | 83% (6) k1 | 67% (6) k0 | 89% (9) k1 | 78% (9) k0 | 83% (6) k0 |
| **iron_shield** | 17% (6) k0 | . | 58% (6) k1 | 67% (6) k1 | 67% (9) k0 | 78% (9) k1 | 100% (6) k0 |
| **opportunist** | 17% (6) k0 | 42% (6) k1 | . | 50% (6) k0 | 67% (9) k2 | 78% (9) k0 | 100% (6) k0 |
| **runner** | 33% (6) k0 | 33% (6) k0 | 50% (6) k0 | . | 56% (9) k1 | 78% (9) k0 | 83% (6) k0 |
| **sword_rush** | 11% (9) k0 | 33% (9) k0 | 33% (9) k2 | 44% (9) k2 | . | 75% (12) k6 | 100% (9) k3 |
| **fists** | 22% (9) k1 | 22% (9) k1 | 22% (9) k1 | 22% (9) k1 | 25% (12) k2 | . | 78% (9) k3 |
| **wood_rush** | 17% (6) k0 | 0% (6) k0 | 0% (6) k0 | 17% (6) k0 | 0% (9) k0 | 22% (9) k1 | . |

## Tag duel-reach (6 rounds)

Sorted by score = mean of (bots - place) / (bots - 1): 1 = always wins, 0 = always out first. A draw = alive at the time cap; the survivors share the places.

| entry | rounds | wins | draws | score | avg place | median survival s | kills | kills/round | avg damage | stone sword (rate, median s) | shield (rate, median s) | most common deaths | failures |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| reach45 | 6 | 4 | 0 | 0.67 | 1.33 | 5 | 4 | 0.67 | 24 | 100%, 1 | 0%, - | player x2 | 0 |
| reach35 | 6 | 2 | 0 | 0.33 | 1.67 | 4 | 2 | 0.33 | 21 | 100%, 1 | 0%, - | player x4 | 0 |

Head-to-head: share of meetings in which the ROW entry placed better than the COLUMN entry (ties count half; number of meetings in brackets; kills of row on column after "k").

| | reach45 | reach35 |
|---|---|---|
| **reach45** | . | 67% (6) k4 |
| **reach35** | 33% (6) k2 | . |
