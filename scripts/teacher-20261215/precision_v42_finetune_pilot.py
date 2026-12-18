"""Pilot a shared MobileNet local-defect head on capture-group held-out photos.

This is offline training only. No candidate is exported unless group testing improves.
"""
from __future__ import annotations

import csv
import json
import random
import sys
from collections import Counter
from pathlib import Path

import numpy as np
import torch
from PIL import Image
from torch import nn
from torch.utils.data import DataLoader, Dataset
from torchvision import models, transforms

ROOT = Path.home() / 'Desktop' / '無塵一新版本' / 'V4.1-原始PPT重裁確認'
sys.path.insert(0, str(Path.home() / 'Desktop' / '無塵一新版本' / '精準裁切-v3' / 'deps'))
from sklearn.model_selection import GroupKFold

PARTS = {
    '頭套': {'fringe': '額頭帽緣', 'earL': '左耳側', 'earR': '右耳側'},
    '無塵衣': {'collar': '領口', 'placket': '胸前衣襟'},
    '手套': {'wristL': '左手腕', 'wristR': '右手腕', 'handL': '雙手袋狀物', 'handR': '雙手袋狀物'},
}
ITEMS = list(PARTS)
MEAN = (.485, .456, .406)
STD = (.229, .224, .225)


def read(path):
    with path.open(encoding='utf-8-sig', newline='') as stream:
        return list(csv.DictReader(stream))


rows = [row for row in read(ROOT / '項目標籤索引.csv') if row['項目'] in PARTS and row['納入'] == '1']
paths = {(int(row['頁碼']), row['部位']): ROOT / row['相對路徑'] for row in read(ROOT / 'ROI裁切索引.csv')}
groups = np.asarray([row['拍攝群組'] for row in rows])
labels = np.asarray([row['訓練標籤'] == 'PASS' for row in rows])
pages = np.asarray([int(row['頁碼']) for row in rows])


class CropDataset(Dataset):
    def __init__(self, indices, training):
        self.examples = []
        self.training = training
        for index in indices:
            row = rows[index]
            page = int(row['頁碼'])
            item = row['項目']
            for region, marker in PARTS[item].items():
                if training and not labels[index] and marker not in row['定位標註']:
                    continue
                self.examples.append((page, region, ITEMS.index(item), int(labels[index]), index))
        self.transform = transforms.Compose([
            transforms.RandomAffine(4, translate=(.03, .03), scale=(.94, 1.06)) if training else nn.Identity(),
            transforms.ColorJitter(brightness=.08, contrast=.08, saturation=.06) if training else nn.Identity(),
            transforms.ToTensor(), transforms.Normalize(MEAN, STD),
        ])
        self.cache = {}
        for page, region, *_ in self.examples:
            key = (page, region)
            if key not in self.cache:
                with Image.open(paths[key]) as image:
                    self.cache[key] = image.convert('RGB').resize((224, 224))

    def __len__(self):
        return len(self.examples)

    def __getitem__(self, i):
        page, region, item, label, photo_index = self.examples[i]
        return self.transform(self.cache[page, region].copy()), item, label, photo_index


class SharedModel(nn.Module):
    def __init__(self):
        super().__init__()
        pretrained = models.mobilenet_v3_small(weights=models.MobileNet_V3_Small_Weights.DEFAULT)
        self.features = pretrained.features
        self.pool = nn.AdaptiveAvgPool2d(1)
        self.head = nn.Linear(576, len(ITEMS))
        for parameter in self.features.parameters():
            parameter.requires_grad = False
        for block in list(self.features.children())[-2:]:
            for parameter in block.parameters():
                parameter.requires_grad = True

    def forward(self, images):
        return self.head(self.pool(self.features(images)).flatten(1))


def fit_and_predict(train, test, device):
    train_data = CropDataset(train, True)
    test_data = CropDataset(test, False)
    counter = Counter((item, label) for _, _, item, label, _ in train_data.examples)
    weights = torch.ones((len(ITEMS), 2), device=device)
    for item in range(len(ITEMS)):
        positive = counter[item, 1]
        negative = counter[item, 0]
        if not positive or not negative:
            raise ValueError(f'No positive/negative local crops for {ITEMS[item]}')
        weights[item, 0] = (positive + negative) / (2 * negative)
        weights[item, 1] = (positive + negative) / (2 * positive)

    model = SharedModel().to(device)
    optim = torch.optim.AdamW([
        {'params': [p for p in model.features.parameters() if p.requires_grad], 'lr': 1e-4},
        {'params': model.head.parameters(), 'lr': 8e-4},
    ], weight_decay=.01)
    train_loader = DataLoader(train_data, batch_size=32, shuffle=True, num_workers=0)
    for epoch in range(8):
        model.train()
        losses = []
        for image, item, label, _ in train_loader:
            image, item, label = image.to(device), item.to(device), label.to(device)
            logits = model(image).gather(1, item[:, None]).squeeze(1)
            loss = nn.functional.binary_cross_entropy_with_logits(logits, label.float(), reduction='none')
            loss = (loss * weights[item, label]).mean()
            optim.zero_grad(set_to_none=True)
            loss.backward()
            optim.step()
            losses.append(float(loss.detach()))
        print(f'  epoch {epoch + 1}/8 loss={np.mean(losses):.4f}', flush=True)

    model.eval()
    result = {i: [] for i in test}
    with torch.inference_mode():
        for image, item, _, photo_index in DataLoader(test_data, batch_size=32, num_workers=0):
            logits = model(image.to(device)).gather(1, item.to(device)[:, None]).squeeze(1)
            for i, value in zip(photo_index.tolist(), logits.sigmoid().cpu().tolist()):
                result[i].append(value)
    return {i: min(values) >= .5 for i, values in result.items()}


def main():
    torch.manual_seed(20261218)
    np.random.seed(20261218)
    random.seed(20261218)
    torch.set_num_threads(4)
    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    predictions = np.full(len(rows), -1, dtype=np.int8)
    for fold, (train, test) in enumerate(GroupKFold(5).split(pages, labels, groups), 1):
        if set(groups[train]) & set(groups[test]):
            raise AssertionError('Capture group leakage')
        print(f'fold {fold}/5 train={len(train)} test={len(test)}', flush=True)
        result = fit_and_predict(train, test, device)
        for i, value in result.items():
            predictions[i] = int(value)
    if (predictions < 0).any():
        raise AssertionError('Incomplete group predictions')
    summary = {}
    for item in ITEMS:
        ix = np.flatnonzero([row['項目'] == item for row in rows])
        y = labels[ix]
        p = predictions[ix].astype(bool)
        summary[item] = {
            'photos': len(ix), 'accuracy': round(float(np.mean(p == y)), 4),
            'passRecall': round(float(np.mean(p[y])), 4),
            'ngRecall': round(float(np.mean(~p[~y])), 4),
            'falseReject': int(np.sum(~p & y)), 'falsePass': int(np.sum(p & ~y)),
        }
    output = ROOT / '訓練成果' / 'v42-finetune-pilot.json'
    output.write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(summary, ensure_ascii=False, indent=2), flush=True)


if __name__ == '__main__':
    main()
