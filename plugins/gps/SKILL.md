---
description: A map in a pane that shows where the user is and guides them along a route, for when they drive, ride or walk while talking to you. Use when the user asks where they are, wants directions or a route somewhere ("me leva até…", "route me to…", "quanto falta?", "how far is it?"), asks for something near them or on the way ("tem posto de gasolina por perto?", "a pharmacy on the way"), or when a message that starts with 🧭 GPS tells you of a turn, a new route or the arrival. Run `aimeros gps where` before you answer anything about their position.
---

# GPS: the user's map, position and route

The user has a map open in a pane, often on a phone on a car mount, and talks to you while moving. The pane reads
the device's position and draws the route. You see what it sees and you set the route, with these commands:

```sh
aimeros gps open                          # open the map beside the conversation
aimeros gps where                         # position, address, speed, heading, the route, the next turns, the ETA
aimeros gps route <destination | lat,lon> # set the destination: words to search for, or coordinates
aimeros gps near "<what>"                 # places near the position, or along the route: numbered pins
aimeros gps pin <lat,lon> "<label>"       # put a pin on the map
aimeros gps clear [route | pins]          # take the route and the pins away
```

## How to use it

- **Ask before you answer.** You do not know where the user is until you run `aimeros gps where`. It also says how
  old the fix is: when it is minutes old the pane is hidden or the phone sleeps, and what you have is where
  they last were. Say so.
- **A destination.** `aimeros gps route "Padaria Aurora, Vila Nova"` searches near the user, takes the first match,
  draws the route and prints the distance, the time, the ETA and the first turns. It also lists the other matches
  with their coordinates: when the first one is not what the user meant, run it again with `<lat,lon>`.
  Before the first position has come it only sets the destination, and the route is worked out when it does.
- **Something on the way.** `aimeros gps near fuel` (or `pharmacy`, `restaurant`, `café`, `supermarket`, `parking`,
  `hospital`, `atm`, `toilets`, `hotel`, `charging station`, in English or Portuguese, or any other words) puts
  numbered pins on the map and prints them with how far each is. With a route they are the ones ahead, in
  order. To go to one, `aimeros gps route <its lat,lon>`: that replaces the destination (there are no stops on
  the way).
- **What the user points at** in the pane comes to you as a `<pane-ref>` line: a place of the map
  ("GPS · -0.01230, 0.04560"), a pin, the destination, a turn of the route. Its coordinates go straight into
  `aimeros gps route` or `aimeros gps pin`.

## The lines that start with 🧭 GPS

While the user follows the map, the pane tells you the few things worth saying, as a message typed into this
conversation:

```
🧭 GPS: In 800 m, turn left onto Rua das Laranjeiras. 3.2 km and 7 min to go, ETA 14:32.
🧭 GPS: off the route: a new one to Padaria Aurora, 5.1 km and 11 min to go, ETA 14:40. Next: in 200 m, turn right onto Avenida Sete.
🧭 GPS: arrived at Padaria Aurora.
```

- The user is driving and hears you (a voice call, or replies read aloud). **Say it in a few words, in their
  language, and stop**: "In 800 metres, turn left onto Rua das Laranjeiras." No preamble, no question, no list.
- Do not run a command for each of these lines. Run `aimeros gps where` only when the user asks something.
- They are rare on purpose (a turn about a minute ahead; never a road that only changes its name). The big
  arrow on the map is what guides the user; you are the voice.

## Rules

- The user's position is private. Do not repeat coordinates or an address back unless they ask, do not write
  them to a file, and do not send them anywhere but these commands.
- Keep answers short and spoken: no tables, no links, no coordinates read aloud. Distances as the map says
  them ("3.2 km", "7 minutes").
- You cannot turn the plugin on, and you cannot give the position yourself: it comes from the pane, on the
  device that moves, while that pane is on screen. When `where` says there is no position, tell the user to
  open the GPS pane on their phone and allow its location.
