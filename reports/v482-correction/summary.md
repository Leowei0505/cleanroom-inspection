# V4.8.2 hat and glove correction

## Confirmed source label

The original photo `20261202-142236.jpg` is included in `V2-實際NG-系統判定合格-1.pptx`. Its photo-only labels are headwear NG, mask PASS, cleanroom suit PASS, gloves NG, and shoes PASS. The latest user correction matches those labels.

## Model changes

- Kept the V4.8 MobileNetV3 feature extractor, ROI layout, and browser inference path.
- Re-trained only the headwear and glove decision heads.
- Restored the photo's glove label to its PPT NG label.
- Kept the two previously user-confirmed black cleanroom-cap PASS examples as PASS.
- Left mask, suit, and shoe heads unchanged from V4.7.2.

## Grouped cross-validation

The original-resolution results below are grouped by source capture. Resolution variants remain in the same source group.

| Item | Accuracy | PASS recall | NG recall | NG false accepts |
| --- | ---: | ---: | ---: | ---: |
| Headwear | 95.83% | 98.82% | 72.73% | 3 / 11 |
| Gloves | 98.02% | 100.00% | 88.89% | 2 / 18 |

The 360p synthetic set measured 94.79% headwear accuracy and 97.03% glove accuracy. The headwear and glove NG recalls are below 90%, so this candidate improves the specific reviewed photo but does not establish a 90% NG recall across the dataset.

## Browser regression check

The local browser ran the V4.8.2 service on the original PPT photo and both confirmed black-cap PASS photos. The target photo returned NG for headwear and gloves, and PASS for mask, suit, and shoes. Both black-cap examples returned PASS for headwear. Classification latency on the target was 208 ms. Image decode, pose localization, and classification together took 474.7 ms on the local desktop browser. This is not an on-device iPhone or tablet timing result.

See `metrics.json` and `label-corrections.json` for the machine-readable validation and label provenance.
