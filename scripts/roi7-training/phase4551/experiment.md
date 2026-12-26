# Phase 4.5.5.1 validation

A left-glove near-PASS exemplar guard was evaluated against the complete 136-photo replay. The correction only applies to direct ROI05 left-glove crops whose minimum distance to the PASS feature bank is at most `0.005`. It preserves all existing weights, feature vectors, and the other six ROI decisions.

| Metric | 4.5.5 | 4.5.5.1 |
| --- | ---: | ---: |
| PASS | 129 | 131 |
| NG | 3 | 1 |
| Review | 4 | 4 |
| PASS photos marked NG | 2 | 0 |
| Confirmed NG photo marked NG | 1 / 1 | 1 / 1 |
| Existing 61-photo holdout unchanged | �X | 61 / 61 |
| ROI box coordinates unchanged | �X | 952 / 952 |

The two corrected PASS reference crops had nearest-bank distances of `0` and `0.00000006`, while their old three-neighbor mean distances were `0.125287` and `0.119390`, both above the `0.115` NG threshold. No holdout photo activated the new guard.

This is a decision-rule correction, not network-weight retraining. It fixes the two existing PASS exemplars and does not establish generalization to novel glove colors, poses, or occlusion patterns. All 136 timing totals remained below 2 seconds on the desktop replay. Android end-to-end timing was not measured.

The scripts depend on the local photo set, feature bank, and replay output. Those data and images are intentionally excluded from the repository.
