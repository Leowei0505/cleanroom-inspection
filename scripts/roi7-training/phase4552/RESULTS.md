# 4.5.5.2 group-exclusive validation

## Scope

- Replayed the same 136 source photos and existing photo-level labels across 25 capture groups.
- Kept the 4.5.5.1 ROI rules, distance thresholds, feature extraction, and model weights unchanged.
- Removed the query photo's entire capture group from every PASS reference bank before scoring that photo.
- First reran with all references enabled. The audit matched the existing 4.5.5.1 output for all 136 overall decisions and all seven per-ROI decisions.
- No external NG samples were added. The dataset has one human-labelled NG photo, so NG generalization remains under-sampled.

## Overall counts

| Version | PASS output | NG output | Review | Correct PASS | PASS incorrectly NG | PASS to review | Correct NG caught |
|---|---:|---:|---:|---:|---:|---:|---:|
| 4.5.5 | 129 | 3 | 4 | 129 | 2 | 4 | 1 |
| 4.5.5.1 | 131 | 1 | 4 | 131 | 0 | 4 | 1 |
| 4.5.5.2 group-exclusive | 107 | 11 | 18 | 107 | 10 | 18 | 1 |

There were 135 human-labelled PASS photos and one NG photo. All ten false NG decisions were PASS photos. The known NG photo remained NG. The group-exclusive result has no evidential basis for a reliable NG recall estimate with only one NG example.

## Main finding

The group-excluded run exposes dependence on same-group PASS exemplars. Nine of the ten PASS-to-NG cases include at least one hand ROI trigger. The left glove had seven PASS-to-NG and six PASS-to-review ROI outcomes. The right glove had five and four. One PASS-to-NG case was triggered by the cap ROI. These are classification changes. The ROI coordinates and image inputs were held constant.

The 136 photos were already involved in 4.5.5.1 development, so this is a group-exclusive reference check, not a fully independent blind test. Do not treat 4.5.5.2 as a replacement for the preserved 4.5.5.1 candidate until the error and review crops have been inspected.

Desktop replay total time was 540.0 ms mean, 571.2 ms P95, and 1265.5 ms maximum. All 136 were below two seconds on this desktop run. This does not measure Android-device latency.

Per-photo predictions, metrics, and crops remain in the local Desktop experiment folder. The photos are intentionally not committed to this repository.
