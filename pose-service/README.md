# MIRA pose service

Turns 12 YOLO11-pose joints (3D, from colour + depth) into exercise predictions
with the KIMORE ST-GCN model, and publishes them on a local, read-only feed
(`127.0.0.1:8766`) for the kiosk's wrong-exercise reminder. Contract and open
risks: [`docs/activity-monitor.md`](../docs/activity-monitor.md).

**No camera code yet.** A camera adapter only has to implement `PoseSource`
(`pose_service/sources.py`). Nothing is stored, and no coordinates, images or
video leave the service.

## Setup (Windows laptop, CPU only)

```
cd pose-service
python -m venv .venv
.venv\Scripts\python -m pip install -r requirements.txt
copy config.example.ini config.ini      # then check model_path
```

## Run

```
.venv\Scripts\python -I -B run.py check --config config.ini   # verify the model file
.venv\Scripts\python -I -B run.py serve --config config.ini   # start the feed
```

`check` refuses to continue if the model file's SHA-256 does not match
`model_sha256`, if it is not plain weights (`torch.load(weights_only=True)`), or
if its metadata or weights do not match the network.

## Tests

```
.venv\Scripts\python -I -B -m unittest discover -s tests -t .
```

Optional real-model test (skipped unless the variable is set):

```
set MIRA_MODEL_PATH=C:\Users\lamya\Downloads\kivo_stgcn_classifier_yolo12.pt
.venv\Scripts\python -I -B -m unittest discover -s tests -t .
```

Tests use synthetic skeletons and a random-weight checkpoint with the real
file's structure; the real model is never needed in git.

## Model input (as in `kimore_stgcn_yolo12.ipynb`)

COCO keypoints 5–16 in this order: L/R shoulder, L/R elbow, L/R wrist, L/R hip,
L/R knee, L/R ankle. Y is flipped to "Y up"; gaps are filled over time; then the
notebook's training order: centre on the hip midpoint, divide by the mean torso
length, resample to 300 frames.

## Mirror check and `flip_x`

At every start the service waits for the patient to raise their **RIGHT** arm
and hold it (`mirror_hold_seconds`, default 1 s), alone in view. Until then
every prediction says `"mirrorCheck": "pending"` and the kiosk gives no
reminders. The log and `/v1/health` show the outcome:

| Result | Meaning | Fix |
|---|---|---|
| `passed` | Camera matches the training data (person's right = larger X, as in KIMORE). | — |
| `failed`, `x_direction` | X runs the other way (typical for a plain pinhole back-projection). | `flip_x = true` in `config.ini`, restart. |
| `failed`, `labels_swapped` | The LEFT wrist went up: the adapter swaps left/right keypoints. | Fix the camera adapter; `flip_x` does not help. |

The decision is final until restart. `flip_x` mirrors only X (applied before
any other preprocessing); Y and Z are untouched.
