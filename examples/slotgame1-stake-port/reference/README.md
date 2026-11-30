# Original Python engine references

These scripts run the **original** `reelwin/math-sdk/games/slotgame-1` code, not the POKIE port.
They need the original checkout and a `zstandard` module import stub (`stub/zstandard.py`; the
game modules import it but these scripts never write compressed books).

From the original checkout root (`/path/to/math-sdk`):

```bash
export PYTHONPATH="/path/to/pokie/examples/slotgame1-stake-port/reference/stub:$PWD"

# Exact base/forced-entry line enumeration + natural trigger rate
python3 /path/to/pokie/examples/slotgame1-stake-port/reference/exact_lines.py

# 200,000 natural-trigger conditional features
python3 /path/to/pokie/examples/slotgame1-stake-port/reference/feature_base.py 200000

# 20,000 forced-entry features for a buy mode
python3 /path/to/pokie/examples/slotgame1-stake-port/reference/feature_buy.py bonus 20000

# The original release validator against the POKIE Stake export (needs real zstandard)
python3 /path/to/pokie/examples/slotgame1-stake-port/reference/validate_pokie_artifact.py \
    --publish-dir /path/to/pokie/examples/slotgame1-stake-port/out/stake
```

Recorded results used by the comparison:

| Run | Result |
|---|---|
| exact lines | base RTP 0.473862558704902, hit 0.09826978785091754, max 90x, 1,029,392 combinations |
| exact forced entry | RTP 0.16868840613133, hit 0.025449098508459177, max 40x, 15,309 combinations |
| trigger rate | 0.009234783524250879 |
| base features, 20,000 | mean 53.7444x, 8.776 respins |
| base features, 200,000 | mean 53.721155x, 8.709 respins |
| bonus features, 20,000 | mean 38.6284x, 9.538 respins |
| multiplier_bonus features, 20,000 | mean 66.9056x, 8.487 respins |
| collector_boost features, 20,000 | mean 95.70785x, 15.033 respins |
| release validator on POKIE `out/stake` | base FAIL (95.8098% < 96.0%), bonus PASS (96.0257%), multiplier_bonus FAIL (96.7674% > 96.7%), collector_boost PASS (96.0967%) |

The original 1,000,000-book artifact's own base sample happened to be lower (feature mean
52.9636x over 9,292 triggers, SE ≈ 0.92x); that difference is within sampling error and is
visible in `../out/report.md`.
