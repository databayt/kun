# Game Pattern

## Status

| Repo    | Pattern                                      | Maturity                        | Canonical |
| ------- | -------------------------------------------- | ------------------------------- | --------- |
| sajiyah | `game/` Cargo workspace + `components/game/` | built, not yet played by people | **yes**   |

Skill: `game` · agent: `rust` · department: tech → game.

## File structure

```
game/
  core/        Game trait, Pad, Random, Log, Screen, Tune. No I/O.
  <name>/      spec.toml (numbers + sources) · build.rs (makes the Spec struct) · src/{lib,body,place,draw,tunes}.rs · tests/
  lab/         headless runner and MCP server
  native/      the window (macroquad), Arabic shaped with cosmic-text
  web/         a few exported functions for the page
scripts/game.mjs                    builds the wasm into a module, and the runs the test compares
src/components/game/<name>.tsx      canvas, keys, touch; the menu is HTML in both languages
src/components/game/<name>-engine.ts  the only file that knows the exports
```

## The contract

```rust
pub trait Game {
    fn step(&mut self, pads: [Pad; 2]);        // one frame
    fn draw(&self, screen: &mut Screen);       // plain pixels
    fn heard(&self) -> &[Tune];                // sounds that began in this frame
    fn state(&self) -> String;                 // all that decides the next frame; hashed for replays
    fn over(&self) -> bool;
    fn numbers(&self) -> Vec<(&str, i32, &str)>;  // name, value, source
    fn tune(&mut self, name: &str, value: i32) -> bool;
}
```

## Standard

| Point     | Rule                                                                                         |
| --------- | -------------------------------------------------------------------------------------------- |
| Movement  | whole numbers in 1/256 of a pixel, never floats                                              |
| Clock     | the shell adds up real time and steps whole frames, at most four at once                     |
| Numbers   | in `spec.toml` with `value`, `from`, `at`; the build stops without them                       |
| Tests     | play by buttons; put a hand on the state only to reach a rare rule                           |
| Same game | the same log gives the same hash on the Mac and in the wasm, checked in the repo's own tests |
| Page      | wasm travels inside a module that loads with the game: no request, no storage                |
| Weight    | under 200 KB compressed; the first game is 27 KB                                             |
| Drawing   | sprites as text in the source; look at a picture after each change                            |

## Do not

- Bring an engine (Bevy, Godot) for a flat game: the build is far larger and frames are no longer the same everywhere. For 3D, Bevy draws and `core` still decides: the `game` skill has the pins and the rules.
- Draw Arabic with macroquad's own text: it breaks the letters.
- Use macroquad on a page: its loader takes the page over and does not leave.
