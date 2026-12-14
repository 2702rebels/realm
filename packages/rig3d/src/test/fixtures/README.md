# Test fixtures

Copies of cad-export's committed output, taken from cad-export commit `78d0beb` (2026-12-14). They are produced and kept
up to date by the exporter's own tests, so refresh them from there instead of editing them here.

| Here                                                                        | In cad-export                                                         |
| --------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `samples/<name>/` (`single-joint`, `double-joint`, `arm-slide`, `elevator`) | `samples/<name>/robot/`                                               |
| `samples/robot.rig.example.json`                                            | `samples/robot.rig.example.json`                                      |
| `vectors/{elevator,resolve,source}.json`                                    | `tests/vectors/` (also run by `src/cad_export/kinematics.py`'s tests) |
| `vectors/hidden-box.{glb,rig.json}`                                         | `tests/vectors/`                                                      |
| `vectors/merged/*.glb`                                                      | `tests/vectors/merged/` (without the Draco and materials files)       |

Draco-compressed fixtures are not copied: loading is the app's job, and the cad-export viewer tests it.
