# Video — one door

A film for a brand (hogwarts / balqalam, mkan, databayt) enters through the **`video`** department
and the **`produce`** ledger, and through nothing else. The other video skills are tools of one stage:

| Skill / plugin                                                | Its place on the line                                                |
| ------------------------------------------------------------- | -------------------------------------------------------------------- |
| `/record`, `/shoot`                                           | assets / visual: real product captures (the only proof of a claim)   |
| `/edit` (video-use, FilmCraft, `hf.sh`, `reel.sh`, `media/*`) | edit, audio, render                                                  |
| `hyperframes:*` plugin                                        | motion graphics, title cards, captions inside `/edit` (stages 07/09) |
| `/higgs`, `/blender`                                          | illustrative scenes, flagged `illustrative:true`                     |
| `media-qa` agent                                              | qa                                                                   |
| `/approve` → `/publish` → `/facebook`                         | approval, publish                                                    |

- The HyperFrames router calls itself the "mandatory entry point" for any video. In this engine it
  is not: a request to _make a film_ goes to `video` → `produce`; HyperFrames is called from a stage.
  A standalone motion graphic or title card with no film (no project) may use it directly.
- `anthropic-skills:saas-promo-video` and `remotion-best-practices` are off the line. Do not use them
  for a databayt film.
- Ship one variant end to end before fanning out markets. A gate waiting for a person shows in
  `produce stalled`; filed friction comes from `produce friction`.
