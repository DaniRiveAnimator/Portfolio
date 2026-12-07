// The hero's vines: one entry per vine. An entry only lists what differs from
// the shared settings (DEFAULT_VINE_CONFIG in main.jsx, where each setting is
// explained); anything from there can be added to an entry to override it.
export const VINE_GLOBAL_COLORS = {
  "vineColor": "#649640",
  "leafStrokeColor": "#649641"
};

export const VINE_CONFIGS = [
  {
    "id": "vine-1",
    "fromY": 0.48,
    "toY": 0.36,
    "points": 10,
    "leaves": 5,
    "seed": 1185
  },
  {
    "id": "vine-1780337345456",
    "fromY": 0.64,
    "toX": 1.06,
    "toY": 0.52,
    "points": 22,
    "stiffness": 0.92,
    "gravity": 1.12,
    "leafSize": 25,
    "leafStart": 0.07,
    "leafEnd": 0.94,
    "flowerStart": 0.2,
    "seed": 12735
  },
  {
    "id": "vine-1780337407318",
    "fromY": 0.27,
    "toX": 1.06,
    "toY": 0.06,
    "points": 24,
    "stiffness": 0.92,
    "gravity": 1.94,
    "leafStart": 0.1,
    "leafEnd": 0.88,
    "flowerStart": 0.2,
    "triggerThreshold": 0.04,
    "seed": 45463
  },
  {
    "id": "vine-1780337475804",
    "fromY": 0.27,
    "toX": 1.01,
    "toY": 0.24,
    "points": 24,
    "stiffness": 0.92,
    "pointerStrength": 5,
    "leaves": 1,
    "leafStart": 0.1,
    "leafEnd": 0.88,
    "flowers": 0,
    "flowerStart": 0.2,
    "triggerThreshold": 0.02,
    "seed": 85546
  },
  {
    "id": "vine-1780338705187",
    "fromX": 0.01,
    "fromY": 0.74,
    "toX": 0,
    "toY": 0.63,
    "points": 17,
    "stiffness": 0.92,
    "pointerStrength": 15,
    "leafStart": 0.7,
    "leafEnd": 0,
    "flowerStart": 0.48,
    "flowerEnd": 1,
    "flowerJitter": 0,
    "seed": 55068
  },
  {
    "id": "vine-1780338750825",
    "fromX": 0,
    "toX": 0,
    "toY": 0.33,
    "points": 24,
    "stiffness": 0.92,
    "pointerStrength": 8,
    "leaves": 5,
    "leafStart": 0.1,
    "leafEnd": 0.88,
    "flowers": 2,
    "seed": 87513
  },
  {
    "id": "vine-1780338810230",
    "fromX": 0,
    "fromY": 0.25,
    "toX": 0,
    "toY": 0.13,
    "points": 17,
    "stiffness": 0.69,
    "gravity": 3,
    "pointerStrength": 11,
    "leafStart": 0.1,
    "leafEnd": 0.88,
    "flowerStart": 0.2,
    "seed": 6567
  },
  {
    "id": "vine-1780338872709",
    "fromX": 0,
    "fromY": 0.52,
    "toX": 0,
    "toY": 0.43,
    "points": 24,
    "stiffness": 0.92,
    "gravity": 3,
    "pointerStrength": 5,
    "leaves": 2,
    "leafStart": 0.56,
    "leafEnd": 0,
    "flowers": 0,
    "flowerStart": 0.2,
    "seed": 6821
  }
];
