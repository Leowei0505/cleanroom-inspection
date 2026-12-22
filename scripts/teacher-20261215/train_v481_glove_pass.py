"""Train the V4.8.1 glove head with the user-confirmed PASS correction."""
from __future__ import annotations

import os
import sys
from pathlib import Path

SCRIPT_DIR = Path(__file__).resolve().parent
os.environ['V48_OUTPUT'] = 'public/models/precision-v481/heads.json'
os.environ['V48_REPORT_DIR'] = 'reports/v481-glove-correction'
os.environ['V48_LABEL_OVERRIDES_PATH'] = str(SCRIPT_DIR / 'v481_glove_label_overrides.json')
os.environ['V48_DEPLOY_ITEMS'] = '鞋套,手套'
os.environ['V48_GLOVE_THRESHOLD_OFFSET'] = '0.05'
sys.path.insert(0, str(SCRIPT_DIR))

import train_v48_resolution

if __name__ == '__main__':
    train_v48_resolution.main()
