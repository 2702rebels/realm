# Test fixtures

Copies of cad-export's output, taken from cad-export's `use-rig3d` branch on 2026-12-16, the first build that embeds
the rig in each `.glb` it writes (FORMAT.md, "The embedded rig"). The `merged` vectors are from commit `78d0beb` and
have no rig in them. All of them are produced and kept up to date by the exporter's own tests, so refresh them from
there instead of editing them here.

| Here                                                                        | In cad-export                                                         |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `samples/<name>/` (`single-joint`, `double-joint`, `arm-slide`, `elevator`) | `samples/<name>/robot/`                                               |
| `samples/robot.rig.example.json`                                            | `samples/robot.rig.example.json`                                      |
| `vectors/{elevator,resolve,source}.json`                                    | `tests/vectors/` (also run by `src/cad_export/kinematics.py`'s tests) |
| `vectors/hidden-box.{glb,rig.json}`                                         | `tests/vectors/`                                                      |
| `vectors/merged/*.glb`                                                      | `tests/vectors/merged/` (without the Draco and materials files)       |

cad-export's sample folders hold only the `.glb`, with the rig inside. The `<Name>.rig.json` beside each sample model
here is that rig as text, the file `cad-export post --noembed` writes. The tests compare each model's embedded rig
with it.

Draco-compressed fixtures are not copied: loading is the app's job, and the cad-export viewer tests it.
