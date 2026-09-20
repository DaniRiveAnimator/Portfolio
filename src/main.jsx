import React, { useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Alignment, Fit, Layout, Rive } from "@rive-app/webgl2";
import Lenis from "lenis";
import { RIVE_VIEW_MODEL_VALUES } from "./rive-values";
import { VINE_CONFIGS, VINE_GLOBAL_COLORS } from "./vine-values";
import { BOOK_CONFIG } from "./book-values";
import { BORDER_SLICE_CONFIG } from "./slice-values";
import "./styles.css";

const RIVE_CANVAS_MAX_DPR = 1.5;
const VINE_SLEEP_AFTER_FRAMES = 55;
const VINE_IDLE_FRAME_DELAY = 180;

function getCanvasRenderRatio() {
  return Math.min(window.devicePixelRatio || 1, RIVE_CANVAS_MAX_DPR);
}

function detectViewModelPropertyType(property) {
  if (!property) return null;
  if (typeof property.trigger === "function") return "trigger";
  if (typeof property.rgb === "function") return "color";
  if (Array.isArray(property.values)) return "enum";
  if (typeof property.value === "number") return "number";
  if (typeof property.value === "string") return "string";
  if (typeof property.value === "boolean") return "boolean";
  if (typeof property.length === "number" && typeof property.instanceAt === "function") {
    return "list";
  }
  return "unknown";
}

function signedColorToRgba(value) {
  const unsigned = Number(value) >>> 0;
  return {
    a: (unsigned >>> 24) & 255,
    r: (unsigned >>> 16) & 255,
    g: (unsigned >>> 8) & 255,
    b: unsigned & 255,
  };
}

function colorPartToHex(value) {
  return value.toString(16).padStart(2, "0");
}

function signedColorToHex(value) {
  const { r, g, b } = signedColorToRgba(value);
  return `#${colorPartToHex(r)}${colorPartToHex(g)}${colorPartToHex(b)}`;
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return {
    r: Number.parseInt(clean.slice(0, 2), 16),
    g: Number.parseInt(clean.slice(2, 4), 16),
    b: Number.parseInt(clean.slice(4, 6), 16),
  };
}

function cleanNumber(value) {
  if (!Number.isFinite(value)) return value;
  return Number.parseFloat(value.toFixed(6));
}

function snapshotViewModelProperty(property) {
  const type = detectViewModelPropertyType(property);
  const base = {
    name: property?.name ?? null,
    type,
  };

  if (!property) return base;
  if (type === "trigger") return base;
  if (type === "color") {
    const rgba = signedColorToRgba(property.value);
    return {
      ...base,
      value: property.value,
      hex: signedColorToHex(property.value),
      alpha: rgba.a,
      rgba,
    };
  }
  if (type === "enum") {
    return {
      ...base,
      value: property.value,
      valueIndex: property.valueIndex,
      values: property.values,
    };
  }
  if (type === "list") {
    return {
      ...base,
      length: property.length,
    };
  }

  return {
    ...base,
    value: typeof property.value === "number" ? cleanNumber(property.value) : property.value,
  };
}

function resolveViewModelProperty(instance, path) {
  if (!instance) return null;

  const readers = [
    instance.number?.bind(instance),
    instance.string?.bind(instance),
    instance.boolean?.bind(instance),
    instance.color?.bind(instance),
    instance.enum?.bind(instance),
    instance.trigger?.bind(instance),
    instance.list?.bind(instance),
  ];

  for (const read of readers) {
    if (!read) continue;
    const property = read(path);
    if (property) return property;
  }

  return null;
}

function createRiveController(riveInstance) {
  const getViewModelByName = (name) => {
    if (!name) return riveInstance.defaultViewModel?.() ?? null;
    return riveInstance.viewModelByName(name) ?? null;
  };

  const getViewModelInstance = (viewModelName, instanceName) => {
    const viewModel = getViewModelByName(viewModelName);
    if (!viewModel) return null;
    if (instanceName) return viewModel.instanceByName(instanceName) ?? null;
    return viewModel.defaultInstance?.() ?? viewModel.instance?.() ?? null;
  };

  const bindViewModel = (viewModelName, instanceName) => {
    const instance = getViewModelInstance(viewModelName, instanceName);
    if (!instance) return null;
    riveInstance.bindViewModelInstance(instance);
    return {
      viewModelName: instance.viewModelName,
      properties: instance.properties.map((property) =>
        snapshotViewModelProperty(resolveViewModelProperty(instance, property.name)),
      ),
    };
  };

  return {
    rive: riveInstance,
    getSummary() {
      return {
        activeArtboard: riveInstance.activeArtboard,
        animationNames: riveInstance.animationNames,
        stateMachineNames: riveInstance.stateMachineNames,
        viewModelCount: riveInstance.viewModelCount,
      };
    },
    listViewModels() {
      return Array.from({ length: riveInstance.viewModelCount }, (_, index) => {
        const viewModel = riveInstance.viewModelByIndex(index);
        if (!viewModel) return null;
        return {
          name: viewModel.name,
          instanceCount: viewModel.instanceCount,
          instanceNames: viewModel.instanceNames,
          properties: viewModel.properties.map((property) => property.name),
        };
      }).filter(Boolean);
    },
    bindViewModel,
    getBoundViewModel() {
      const instance = riveInstance.viewModelInstance;
      if (!instance) return null;
      return {
        viewModelName: instance.viewModelName,
        properties: instance.properties.map((property) =>
          snapshotViewModelProperty(resolveViewModelProperty(instance, property.name)),
        ),
      };
    },
    getProperty(path) {
      const instance = riveInstance.viewModelInstance;
      const property = resolveViewModelProperty(instance, path);
      return snapshotViewModelProperty(property);
    },
    setProperty(path, value) {
      const instance = riveInstance.viewModelInstance;
      const property = resolveViewModelProperty(instance, path);
      const type = detectViewModelPropertyType(property);

      if (!property) {
        throw new Error(`View model property not found: ${path}`);
      }

      if (type === "trigger") {
        property.trigger();
        return snapshotViewModelProperty(property);
      }

      if (type === "color") {
        if (typeof value === "string") {
          const rgb = hexToRgb(value);
          if (!rgb) throw new Error(`Invalid color value: ${value}`);
          property.argb(signedColorToRgba(property.value).a, rgb.r, rgb.g, rgb.b);
          return snapshotViewModelProperty(property);
        }

        if (value && typeof value === "object") {
          const rgb = hexToRgb(value.hex ?? signedColorToHex(property.value));
          if (!rgb) throw new Error(`Invalid color value: ${value.hex}`);
          property.argb(value.alpha ?? signedColorToRgba(property.value).a, rgb.r, rgb.g, rgb.b);
          return snapshotViewModelProperty(property);
        }
      }

      if (type === "enum" && typeof value === "number") {
        property.valueIndex = value;
        return snapshotViewModelProperty(property);
      }

      property.value = value;
      return snapshotViewModelProperty(property);
    },
  };
}

function formatPropertyValue(property) {
  if (property.type === "color") {
    return `{ hex: "${property.hex}", alpha: ${property.alpha} }`;
  }

  if (property.type === "string") return JSON.stringify(property.value);
  if (property.type === "trigger") return "trigger";
  return JSON.stringify(property.value);
}

function generateViewModelCode(properties) {
  const editableProperties = properties.filter((property) => property.type !== "list");
  const lines = editableProperties.map((property) => {
    if (property.type === "trigger") {
      return `window.cardFireRive.setProperty("${property.name}");`;
    }

    return `window.cardFireRive.setProperty("${property.name}", ${formatPropertyValue(property)});`;
  });

  return lines.join("\n");
}

function applyViewModelValues(controller, values) {
  values.forEach((property) => {
    if (property.type === "trigger" || property.type === "list") return;
    controller.setProperty(property.name, property.value);
  });
}

function setRivePlayback(riveInstance, shouldPlay) {
  if (!riveInstance) return;
  try {
    if (shouldPlay) {
      riveInstance.play?.();
    } else {
      riveInstance.pause?.();
    }
  } catch (error) {
    console.warn("Could not update Rive playback state", error);
  }
}

function observeRiveVisibility(element, getRiveInstance) {
  if (!element || typeof IntersectionObserver === "undefined") {
    return () => {};
  }

  let isIntersecting = true;
  const updatePlayback = () => {
    setRivePlayback(getRiveInstance(), isIntersecting && !document.hidden);
  };

  const observer = new IntersectionObserver(
    ([entry]) => {
      isIntersecting = Boolean(entry?.isIntersecting);
      updatePlayback();
    },
    {
      root: null,
      threshold: 0.01,
    },
  );

  observer.observe(element);
  document.addEventListener("visibilitychange", updatePlayback);

  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", updatePlayback);
  };
}

function isElementVisibleInViewport(element) {
  if (!element) return true;
  const rect = element.getBoundingClientRect();
  return rect.bottom > 0 && rect.right > 0 && rect.top < window.innerHeight && rect.left < window.innerWidth;
}

function setRockMetafyHoverState(value) {
  window.rockMetafyHoverState = value;
  try {
    window.rockMetafyRive?.setProperty("booleanProperty", value);
  } catch (error) {
    console.warn("Could not update rock-metafy booleanProperty", error);
  }
}

function RivePropertyControl({ property, onChange, onRefresh }) {
  if (property.type === "number") {
    return (
      <div className="rive-dev-row">
        <label htmlFor={`rive-dev-${property.name}`}>{property.name}</label>
        <input
          id={`rive-dev-${property.name}`}
          type="number"
          step="0.1"
          inputMode="decimal"
          value={property.value ?? 0}
          onChange={(event) => {
            const nextValue = Number.parseFloat(event.target.value);
            if (Number.isNaN(nextValue)) return;
            onChange(property.name, nextValue);
          }}
        />
      </div>
    );
  }

  if (property.type === "color") {
    return (
      <div className="rive-dev-row rive-dev-color-row">
        <label htmlFor={`rive-dev-${property.name}`}>{property.name}</label>
        <input
          id={`rive-dev-${property.name}`}
          type="color"
          value={property.hex}
          onChange={(event) =>
            onChange(property.name, {
              hex: event.target.value,
              alpha: property.alpha,
            })
          }
        />
        <input
          aria-label={`${property.name} alpha`}
          min="0"
          max="255"
          type="number"
          value={property.alpha}
          onChange={(event) =>
            onChange(property.name, {
              hex: property.hex,
              alpha: Number(event.target.value),
            })
          }
        />
      </div>
    );
  }

  if (property.type === "boolean") {
    return (
      <label className="rive-dev-row rive-dev-check">
        <span>{property.name}</span>
        <input
          type="checkbox"
          checked={Boolean(property.value)}
          onChange={(event) => onChange(property.name, event.target.checked)}
        />
      </label>
    );
  }

  if (property.type === "string") {
    return (
      <div className="rive-dev-row">
        <label htmlFor={`rive-dev-${property.name}`}>{property.name}</label>
        <input
          id={`rive-dev-${property.name}`}
          type="text"
          value={property.value ?? ""}
          onChange={(event) => onChange(property.name, event.target.value)}
        />
      </div>
    );
  }

  if (property.type === "enum") {
    return (
      <div className="rive-dev-row">
        <label htmlFor={`rive-dev-${property.name}`}>{property.name}</label>
        <select
          id={`rive-dev-${property.name}`}
          value={property.value}
          onChange={(event) => onChange(property.name, event.target.value)}
        >
          {property.values.map((value) => (
            <option key={value} value={value}>
              {value}
            </option>
          ))}
        </select>
      </div>
    );
  }

  if (property.type === "trigger") {
    return (
      <div className="rive-dev-row">
        <span>{property.name}</span>
        <button type="button" onClick={() => onChange(property.name)}>
          Fire
        </button>
      </div>
    );
  }

  return (
    <div className="rive-dev-row">
      <span>{property.name}</span>
      <button type="button" onClick={onRefresh}>
        Refresh
      </button>
    </div>
  );
}

function RiveDevPanel() {
  const [ready, setReady] = useState(() => Boolean(window.cardFireRive));
  const [hidden, setHidden] = useState(true);
  const [viewModels, setViewModels] = useState([]);
  const [boundModel, setBoundModel] = useState(null);
  const [selectedModel, setSelectedModel] = useState("");
  const [selectedInstance, setSelectedInstance] = useState("");
  const [message, setMessage] = useState("");

  const refresh = () => {
    const controller = window.cardFireRive;
    if (!controller) {
      setReady(false);
      return;
    }

    const models = controller.listViewModels();
    const bound = controller.getBoundViewModel();
    setReady(true);
    setViewModels(models);
    setBoundModel(bound);
    setSelectedModel(bound?.viewModelName ?? models[0]?.name ?? "");
    setSelectedInstance((current) => current || models[0]?.instanceNames?.[0] || "");
  };

  useEffect(() => {
    refresh();
    const onReady = () => refresh();
    window.addEventListener("card-fire-rive-ready", onReady);
    return () => window.removeEventListener("card-fire-rive-ready", onReady);
  }, []);

  const currentModel = useMemo(
    () => viewModels.find((model) => model.name === selectedModel) ?? viewModels[0],
    [selectedModel, viewModels],
  );

  const properties = boundModel?.properties ?? [];
  const generatedCode = useMemo(() => generateViewModelCode(properties), [properties]);

  const bindSelected = () => {
    const controller = window.cardFireRive;
    if (!controller || !selectedModel) return;
    controller.bindViewModel(selectedModel, selectedInstance || undefined);
    refresh();
  };

  const changeProperty = (name, value) => {
    const controller = window.cardFireRive;
    if (!controller) return;
    try {
      controller.setProperty(name, value);
      setMessage("");
      refresh();
    } catch (error) {
      setMessage(error.message);
    }
  };

  const copyCode = async () => {
    await navigator.clipboard.writeText(generatedCode);
    setMessage("Copied code values");
  };

  const applyToCode = async () => {
    try {
      const response = await fetch("/__rive-dev/apply-values", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ properties }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not update code values");
      }
      setMessage(`Applied ${result.count} values to code`);
    } catch (error) {
      setMessage(`${error.message}. Is Vite dev server running?`);
    }
  };

  if (hidden) {
    return (
      <button className="rive-dev-tab" type="button" onClick={() => setHidden(false)}>
        Rive VM
      </button>
    );
  }

  return (
    <aside className="rive-dev-panel" aria-label="Rive view model editor" data-lenis-prevent>
      <div className="rive-dev-header">
        <div>
          <strong>Rive VM</strong>
          <span>{ready ? "Live" : "Waiting"}</span>
        </div>
        <button type="button" onClick={() => setHidden(true)} aria-label="Hide Rive VM panel">
          Hide
        </button>
      </div>

      {!ready ? (
        <p className="rive-dev-note">Waiting for the Rive file to load.</p>
      ) : viewModels.length === 0 ? (
        <p className="rive-dev-note">No view models found in this Rive file.</p>
      ) : (
        <>
          <div className="rive-dev-row">
            <label htmlFor="rive-dev-model">Model</label>
            <select
              id="rive-dev-model"
              value={selectedModel}
              onChange={(event) => setSelectedModel(event.target.value)}
            >
              {viewModels.map((model) => (
                <option key={model.name} value={model.name}>
                  {model.name}
                </option>
              ))}
            </select>
          </div>

          <div className="rive-dev-row">
            <label htmlFor="rive-dev-instance">Instance</label>
            <select
              id="rive-dev-instance"
              value={selectedInstance}
              onChange={(event) => setSelectedInstance(event.target.value)}
            >
              {(currentModel?.instanceNames ?? []).map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <button className="rive-dev-action" type="button" onClick={bindSelected}>
            Bind selected
          </button>

          <div className="rive-dev-controls">
            {properties.map((property) => (
              <RivePropertyControl
                key={property.name}
                property={property}
                onChange={changeProperty}
                onRefresh={refresh}
              />
            ))}
          </div>

          <div className="rive-dev-code">
            <div className="rive-dev-code-head">
              <span>Code values</span>
              <div className="rive-dev-code-actions">
                <button type="button" onClick={applyToCode}>
                  Apply to code
                </button>
                <button type="button" onClick={copyCode}>
                  Copy
                </button>
              </div>
            </div>
            <pre>{generatedCode || "// No editable properties"}</pre>
          </div>
        </>
      )}

      {message ? <p className="rive-dev-message">{message}</p> : null}
    </aside>
  );
}

function InstagramIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="icon outline-icon">
      <rect x="2.5" y="2.5" width="15" height="15" rx="4.25" />
      <circle cx="10" cy="10" r="3.5" />
      <circle cx="14.4" cy="5.8" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function XIcon() {
  return (
    <svg viewBox="0 0 19 17" aria-hidden="true" className="icon">
      <path
        fill="currentColor"
        d="M14.64 0h2.9l-6.34 7.24 7.46 9.86h-5.84l-4.57-5.98-5.23 5.98H.12l6.78-7.75L-.25 0h5.99l4.13 5.46L14.64 0Zm-1.02 15.36h1.61L4.86 1.65H3.13l10.49 13.71Z"
      />
    </svg>
  );
}

function LinkedinIcon() {
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="icon">
      <path
        fill="currentColor"
        d="M4.4 6.75H1.72V18h2.68V6.75ZM3.06 1.5C2.2 1.5 1.5 2.2 1.5 3.06s.7 1.56 1.56 1.56 1.56-.7 1.56-1.56S3.92 1.5 3.06 1.5ZM18.5 11.8c0-3.48-1.86-5.1-4.34-5.1-2 0-2.9 1.1-3.4 1.88V6.75H8.08V18h2.68v-5.56c0-1.49.28-2.93 2.13-2.93 1.82 0 1.84 1.7 1.84 3.02V18h2.68v-6.2h1.09Z"
      />
    </svg>
  );
}

function RiveCanvas() {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let riveInstance;
    let observer;
    let visibilityCleanup;

    const sizeCanvas = () => {
      riveInstance?.resizeDrawingSurfaceToCanvas(getCanvasRenderRatio());
    };

    sizeCanvas();
    riveInstance = new Rive({
      src: "/card_fire_fixed.riv",
      canvas,
      artboard: "main",
      stateMachines: "State Machine 1",
      autoplay: true,
      layout: new Layout({
        fit: Fit.Cover,
        alignment: Alignment.Center,
      }),
      onLoad: () => {
        sizeCanvas();
        riveInstance.resizeDrawingSurfaceToCanvas(getCanvasRenderRatio());
        setRivePlayback(riveInstance, isElementVisibleInViewport(canvas) && !document.hidden);

        const controller = createRiveController(riveInstance);
        if (riveInstance.viewModelCount > 0) {
          controller.bindViewModel();
          applyViewModelValues(controller, RIVE_VIEW_MODEL_VALUES);
        }
        window.cardFireRive = controller;
        window.dispatchEvent(new CustomEvent("card-fire-rive-ready"));
      },
    });

    observer = new ResizeObserver(sizeCanvas);
    observer.observe(canvas);
    visibilityCleanup = observeRiveVisibility(canvas, () => riveInstance);

    return () => {
      observer?.disconnect();
      visibilityCleanup?.();
      if (window.cardFireRive?.rive === riveInstance) {
        delete window.cardFireRive;
      }
      riveInstance?.cleanup();
    };
  }, []);

  return <canvas ref={canvasRef} />;
}

const DEFAULT_VINE_GLOBAL_COLORS = {
  vineColor: "#496E2F",
  leafStrokeColor: "#496E2F",
};
const LEAF_FILL_COLOR = "#8BAF58";

const DEFAULT_VINE_CONFIG = {
  id: "vine-1",
  label: "Right vine",
  fromMode: "selector",
  fromSelector: ".copy-card",
  fromX: 1,
  fromY: 0.48,
  fromAttach: 100,
  toMode: "viewport",
  toSelector: "",
  toX: 1.08,
  toY: 0.36,
  toAttach: 100,
  points: 24,
  iterations: 7,
  stiffness: 0.92,
  sag: 0.42,
  gravity: 0.42,
  wind: 0,
  pointerStrength: 1,
  thickness: 7,
  leaves: 6,
  leafSize: 24,
  leafStart: 0.12,
  leafEnd: 0.88,
  leafJitter: 0.08,
  leafOffset: 0,
  leafAngle: 68,
  leafAttach: 0,
  flowers: 0,
  flowerSize: 23,
  flowerStart: 0.2,
  flowerEnd: 0.8,
  flowerJitter: 0.06,
  flowerOffset: 0,
  flowerAngle: 0,
  triggerSelector: ".center-content",
  triggerThreshold: 0.01,
  seed: 1201,
  color: "#58ad8c",
};

function normalizeHexColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
}

function normalizeVineColors(colors = {}) {
  return {
    vineColor: normalizeHexColor(colors.vineColor, DEFAULT_VINE_GLOBAL_COLORS.vineColor),
    leafStrokeColor: normalizeHexColor(colors.leafStrokeColor, DEFAULT_VINE_GLOBAL_COLORS.leafStrokeColor),
  };
}

function normalizeVineConfig(config, index = 0) {
  return {
    ...DEFAULT_VINE_CONFIG,
    ...config,
    id: config?.id || `vine-${index + 1}`,
    label: config?.label || `Vine ${index + 1}`,
  };
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function readNumber(value, fallback) {
  const nextValue = Number.parseFloat(value);
  return Number.isNaN(nextValue) ? fallback : nextValue;
}

function normalizeSliceConfig(config = BORDER_SLICE_CONFIG) {
  const sourceWidth = Math.max(1, readNumber(config.sourceWidth, 470));
  const sourceHeight = Math.max(1, readNumber(config.sourceHeight, 812));
  const width = Math.max(1, readNumber(config.width, sourceWidth));
  const height = Math.max(1, readNumber(config.height, sourceHeight));
  const legacyXGuides = [
    readNumber(config.sliceLeft, 145),
    sourceWidth - readNumber(config.sliceRight, 58),
  ];
  const legacyYGuides = [
    readNumber(config.sliceTop, 67),
    sourceHeight - readNumber(config.sliceBottom, 82),
  ];
  const xGuides = normalizeSliceGuides(config.xGuides || legacyXGuides, sourceWidth);
  const yGuides = normalizeSliceGuides(config.yGuides || legacyYGuides, sourceHeight);

  return {
    source: config.source || "/borders-top-right.svg",
    sourceWidth,
    sourceHeight,
    width,
    height,
    top: readNumber(config.top, 0),
    left: readNumber(config.left, 0),
    right: readNumber(config.right, 0),
    bottom: readNumber(config.bottom, 0),
    horizontalConstraint: ["left", "right", "center", "stretch"].includes(config.horizontalConstraint)
      ? config.horizontalConstraint
      : "right",
    verticalConstraint: ["top", "bottom", "center", "stretch"].includes(config.verticalConstraint)
      ? config.verticalConstraint
      : "top",
    xGuides,
    yGuides,
    columnModes: normalizeSliceModes(config.columnModes, xGuides.length + 1),
    rowModes: normalizeSliceModes(config.rowModes, yGuides.length + 1),
    breakpoints: normalizeSliceBreakpoints(config.breakpoints, sourceWidth, sourceHeight, xGuides, yGuides, config.columnModes, config.rowModes),
    showGuides: Boolean(config.showGuides),
  };
}

function normalizeSliceBreakpoint(
  breakpoint,
  index,
  sourceWidth,
  sourceHeight,
  fallbackXGuides,
  fallbackYGuides,
  fallbackColumnModes,
  fallbackRowModes,
) {
  const maxWidth = Math.round(clampValue(readNumber(breakpoint?.maxWidth, index === 0 ? 700 : 360), 1, 10000));
  const xGuides = normalizeSliceGuides(breakpoint?.xGuides || fallbackXGuides, sourceWidth);
  const yGuides = normalizeSliceGuides(breakpoint?.yGuides || fallbackYGuides, sourceHeight);

  return {
    id: breakpoint?.id || `slice-bp-${maxWidth}-${index + 1}`,
    label: breakpoint?.label || `<= ${maxWidth}px`,
    maxWidth,
    xGuides,
    yGuides,
    columnModes: normalizeSliceModes(breakpoint?.columnModes || fallbackColumnModes, xGuides.length + 1),
    rowModes: normalizeSliceModes(breakpoint?.rowModes || fallbackRowModes, yGuides.length + 1),
  };
}

function normalizeSliceBreakpoints(
  breakpoints,
  sourceWidth,
  sourceHeight,
  fallbackXGuides,
  fallbackYGuides,
  fallbackColumnModes,
  fallbackRowModes,
) {
  return (Array.isArray(breakpoints) ? breakpoints : [])
    .map((breakpoint, index) =>
      normalizeSliceBreakpoint(
        breakpoint,
        index,
        sourceWidth,
        sourceHeight,
        fallbackXGuides,
        fallbackYGuides,
        fallbackColumnModes,
        fallbackRowModes,
      ),
    )
    .sort((a, b) => b.maxWidth - a.maxWidth);
}

function getSliceVariantForWidth(config, viewportWidth, editBreakpointId = "base") {
  const normalized = normalizeSliceConfig(config);
  if (editBreakpointId !== "base") {
    const selectedBreakpoint = normalized.breakpoints.find((breakpoint) => breakpoint.id === editBreakpointId);
    if (selectedBreakpoint) {
      return {
        ...normalized,
        xGuides: selectedBreakpoint.xGuides,
        yGuides: selectedBreakpoint.yGuides,
        columnModes: selectedBreakpoint.columnModes,
        rowModes: selectedBreakpoint.rowModes,
      };
    }
  }

  const matchingBreakpoint = normalized.breakpoints
    .slice()
    .sort((a, b) => a.maxWidth - b.maxWidth)
    .find((breakpoint) => viewportWidth <= breakpoint.maxWidth);

  return matchingBreakpoint
    ? {
        ...normalized,
        xGuides: matchingBreakpoint.xGuides,
        yGuides: matchingBreakpoint.yGuides,
        columnModes: matchingBreakpoint.columnModes,
        rowModes: matchingBreakpoint.rowModes,
      }
    : normalized;
}

function updateSliceVariant(config, breakpointId, patch) {
  const normalized = normalizeSliceConfig(config);
  if (breakpointId === "base") {
    return normalizeSliceConfig({ ...normalized, ...patch });
  }

  return normalizeSliceConfig({
    ...normalized,
    breakpoints: normalized.breakpoints.map((breakpoint) =>
      breakpoint.id === breakpointId ? { ...breakpoint, ...patch } : breakpoint,
    ),
  });
}

function normalizeSliceGuides(guides, size) {
  return [...new Set((Array.isArray(guides) ? guides : [])
    .map((guide) => Math.round(clampValue(readNumber(guide, 0), 1, size - 1)))
    .filter((guide) => guide > 0 && guide < size))]
    .sort((a, b) => a - b);
}

function normalizeSliceModes(modes, count) {
  const allowedModes = new Set(["fixed", "stretch", "repeat"]);
  return Array.from({ length: count }, (_, index) => {
    const mode = Array.isArray(modes) ? modes[index] : undefined;
    return allowedModes.has(mode) ? mode : index === 0 || index === count - 1 ? "fixed" : "stretch";
  });
}

function buildSliceRanges(guides, size) {
  const points = [0, ...guides, size];
  return points.slice(0, -1).map((start, index) => ({
    start,
    size: Math.max(1, points[index + 1] - start),
  }));
}

function distributeSliceRanges(sourceRanges, modes, targetSize) {
  const flexibleModes = new Set(["stretch", "repeat"]);
  const fixedSize = sourceRanges.reduce(
    (total, range, index) => total + (flexibleModes.has(modes[index]) ? 0 : range.size),
    0,
  );
  const flexibleRanges = sourceRanges.filter((_, index) => flexibleModes.has(modes[index]));
  const flexibleSourceTotal = flexibleRanges.reduce((total, range) => total + range.size, 0);
  const flexibleTargetTotal = Math.max(1, targetSize - fixedSize);
  let cursor = 0;

  return sourceRanges.map((range, index) => {
    const mode = modes[index];
    const size =
      flexibleModes.has(mode)
        ? Math.max(1, (range.size / Math.max(1, flexibleSourceTotal || flexibleRanges.length)) * flexibleTargetTotal)
        : range.size;
    const destination = { start: cursor, size };
    cursor += size;
    return destination;
  });
}

function getSlicePositionStyle(config) {
  const style = {};

  if (config.verticalConstraint === "bottom") {
    style.bottom = `${config.bottom}px`;
  } else if (config.verticalConstraint === "center") {
    style.top = "50%";
    style.transform = "translateY(-50%)";
  } else if (config.verticalConstraint === "stretch") {
    style.top = `${config.top}px`;
  } else {
    style.top = `${config.top}px`;
  }

  if (config.horizontalConstraint === "left") {
    style.left = `${config.left}px`;
  } else if (config.horizontalConstraint === "center") {
    style.left = "50%";
    style.transform = `${style.transform ? `${style.transform} ` : ""}translateX(-50%)`;
  } else if (config.horizontalConstraint === "stretch") {
    style.left = `${config.left}px`;
  } else {
    style.right = `${config.right}px`;
  }

  return style;
}

function formatScrubNumber(value, step = 1) {
  const precision = step < 1 ? Math.min(4, Math.max(2, String(step).split(".")[1]?.length || 2)) : 2;
  const rounded = Number(value.toFixed(precision));
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

function defaultBookPanelPosition() {
  if (typeof window === "undefined") return { x: 16, y: 16 };
  return {
    x: Math.max(12, window.innerWidth - 396),
    y: 16,
  };
}

function clampPanelPosition(position) {
  if (typeof window === "undefined") return position;
  return {
    x: clampValue(position.x, 8, Math.max(8, window.innerWidth - 80)),
    y: clampValue(position.y, 8, Math.max(8, window.innerHeight - 72)),
  };
}

function LenisSmoothScroll() {
  const frameRef = useRef(0);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return undefined;
    }

    const lenis = new Lenis({
      lerp: 0.085,
      smoothWheel: true,
      syncTouch: true,
      wheelMultiplier: 1,
      touchMultiplier: 1,
    });

    const raf = (time) => {
      lenis.raf(time);
      frameRef.current = requestAnimationFrame(raf);
    };
    frameRef.current = requestAnimationFrame(raf);

    return () => {
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      lenis.destroy();
    };
  }, []);

  return null;
}

function seededNoise(seed, index) {
  const x = Math.sin(seed * 12.9898 + index * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

function resolveVineAnchor(config, prefix, container) {
  const mode = config[`${prefix}Mode`];
  const selector = config[`${prefix}Selector`];
  const x = config[`${prefix}X`];
  const y = config[`${prefix}Y`];
  const containerRect = container.getBoundingClientRect();

  if (mode === "selector" && selector) {
    const element = document.querySelector(selector);
    if (element) {
      const rect = element.getBoundingClientRect();
      return {
        x: rect.left + rect.width * x - containerRect.left,
        y: rect.top + rect.height * y - containerRect.top,
      };
    }
  }

  return {
    x: window.innerWidth * x - containerRect.left,
    y: window.innerHeight * y - containerRect.top,
  };
}

function blendVineAnchor(restAnchor, liveAnchor, strength) {
  const amount = clampValue(strength / 100, 0, 1);
  return {
    x: restAnchor.x + (liveAnchor.x - restAnchor.x) * amount,
    y: restAnchor.y + (liveAnchor.y - restAnchor.y) * amount,
  };
}

function getElementVisibilityRatio(element) {
  if (!element) return 1;
  const rect = element.getBoundingClientRect();
  const visibleWidth = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
  const visibleHeight = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
  const area = Math.max(1, rect.width * rect.height);
  return (visibleWidth * visibleHeight) / area;
}

function isVineTriggerActive(config) {
  if (!config.triggerSelector) return true;
  const element = document.querySelector(config.triggerSelector);
  if (!element) return true;
  return getElementVisibilityRatio(element) >= config.triggerThreshold;
}

function createVineParticles(config, start, end) {
  const count = clampValue(Math.round(config.points), 4, 80);
  return Array.from({ length: count }, (_, index) => {
    const t = index / (count - 1);
    const curve = Math.sin(t * Math.PI) * config.sag * 120;
    const x = start.x + (end.x - start.x) * t;
    const y = start.y + (end.y - start.y) * t + curve;
    return { x, y, px: x, py: y };
  });
}

function buildVinePath(points) {
  if (points.length < 2) return "";

  let path = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
  for (let index = 1; index < points.length - 1; index += 1) {
    const current = points[index];
    const next = points[index + 1];
    const midX = (current.x + next.x) / 2;
    const midY = (current.y + next.y) / 2;
    path += ` Q ${current.x.toFixed(2)} ${current.y.toFixed(2)} ${midX.toFixed(2)} ${midY.toFixed(2)}`;
  }

  const last = points[points.length - 1];
  return `${path} L ${last.x.toFixed(2)} ${last.y.toFixed(2)}`;
}

function buildVineLeaves(points, config) {
  const count = Math.round(config.leaves);
  if (points.length < 4 || count <= 0) return [];

  const start = Math.min(config.leafStart, config.leafEnd);
  const end = Math.max(config.leafStart, config.leafEnd);
  const range = Math.max(0.01, end - start);

  return Array.from({ length: count }, (_, index) => {
    const baseT = (index + 1) / (count + 1);
    const jitter = (seededNoise(config.seed, index) - 0.5) * config.leafJitter;
    const t = clampValue(start + baseT * range + jitter, 0.02, 0.98);
    const pointIndex = clampValue(Math.round(t * (points.length - 1)), 1, points.length - 2);
    const before = points[pointIndex - 1];
    const point = points[pointIndex];
    const after = points[pointIndex + 1];
    let tangentAngle = Math.atan2(after.y - before.y, after.x - before.x);
    if (Math.cos(tangentAngle) < 0) {
      tangentAngle += Math.PI;
    }
    const tangentX = Math.cos(tangentAngle);
    const tangentY = Math.sin(tangentAngle);
    const normalX = -tangentY;
    const normalY = tangentX;
    const angle = (tangentAngle * 180) / Math.PI;
    const side = seededNoise(config.seed + 29, index) > 0.5 ? 1 : -1;
    const scale = 0.78 + seededNoise(config.seed + 71, index) * 0.38;
    const size = config.leafSize * scale;
    const attachOffset = config.leafAttach * size;
    return {
      id: `${pointIndex}-${index}`,
      x: point.x + normalX * config.leafOffset,
      y: point.y + normalY * config.leafOffset,
      angle: angle + side * (config.leafAngle + seededNoise(config.seed + 113, index) * 10),
      size,
      attachOffset,
    };
  });
}

function buildVineFlowers(points, config) {
  const count = Math.round(config.flowers);
  if (points.length < 4 || count <= 0) return [];

  const start = Math.min(config.flowerStart, config.flowerEnd);
  const end = Math.max(config.flowerStart, config.flowerEnd);
  const range = Math.max(0.01, end - start);

  return Array.from({ length: count }, (_, index) => {
    const baseT = (index + 1) / (count + 1);
    const jitter = (seededNoise(config.seed + 401, index) - 0.5) * config.flowerJitter;
    const t = clampValue(start + baseT * range + jitter, 0.02, 0.98);
    const pointIndex = clampValue(Math.round(t * (points.length - 1)), 1, points.length - 2);
    const before = points[pointIndex - 1];
    const point = points[pointIndex];
    const after = points[pointIndex + 1];
    let tangentAngle = Math.atan2(after.y - before.y, after.x - before.x);
    if (Math.cos(tangentAngle) < 0) {
      tangentAngle += Math.PI;
    }
    const normalX = -Math.sin(tangentAngle);
    const normalY = Math.cos(tangentAngle);
    const scale = 0.86 + seededNoise(config.seed + 503, index) * 0.28;

    return {
      id: `${pointIndex}-${index}`,
      x: point.x + normalX * config.flowerOffset,
      y: point.y + normalY * config.flowerOffset,
      angle: (tangentAngle * 180) / Math.PI + config.flowerAngle,
      size: config.flowerSize * scale,
    };
  });
}

function areRenderedVinesSame(previousVines, nextVines) {
  if (previousVines.length !== nextVines.length) return false;
  return nextVines.every((vine, index) => previousVines[index] === vine);
}

function ProceduralVines({ configs, colors = DEFAULT_VINE_GLOBAL_COLORS }) {
  const containerRef = useRef(null);
  const vineColors = normalizeVineColors(colors);
  const pageVisibleRef = useRef(true);
  const pointerRef = useRef({ active: false, x: 0, y: 0 });
  const simulationRef = useRef(new Map());
  const renderedRef = useRef([]);
  const [renderedVines, setRenderedVines] = useState([]);

  useEffect(() => {
    let frameId;
    let idleTimeoutId;
    let lastTime = performance.now();
    let wasPageVisible = document.visibilityState !== "hidden";

    const scheduleUpdate = (delay = 0) => {
      if (delay > 0) {
        idleTimeoutId = window.setTimeout(() => {
          frameId = requestAnimationFrame(update);
        }, delay);
        return;
      }

      frameId = requestAnimationFrame(update);
    };

    const resetVineMotion = () => {
      pointerRef.current.active = false;
      simulationRef.current.forEach((simulation) => {
        if (!Array.isArray(simulation.particles)) return;
        simulation.particles = simulation.particles.map((particle) => ({
          ...particle,
          px: particle.x,
          py: particle.y,
        }));
        simulation.settleFrames = 0;
        simulation.asleep = false;
      });
    };

    const updatePageVisibility = () => {
      const isPageVisible = document.visibilityState !== "hidden";
      pageVisibleRef.current = isPageVisible;

      if (isPageVisible && !wasPageVisible) {
        lastTime = performance.now();
        resetVineMotion();
      }

      wasPageVisible = isPageVisible;
    };

    updatePageVisibility();
    document.addEventListener("visibilitychange", updatePageVisibility);

    const updatePointer = (event) => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      pointerRef.current = {
        active: true,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    };

    const clearPointer = () => {
      pointerRef.current.active = false;
    };

    window.addEventListener("pointermove", updatePointer, { passive: true });
    window.addEventListener("pointerleave", clearPointer);

    const update = (time) => {
      const container = containerRef.current;
      if (!container) {
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      if (!pageVisibleRef.current) {
        lastTime = time;
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      const rawDelta = time - lastTime;
      if (rawDelta > 250) {
        lastTime = time;
        resetVineMotion();
      }

      const activeConfigs = configs.filter(isVineTriggerActive);
      if (activeConfigs.length === 0) {
        lastTime = time;
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      const nextRendered = activeConfigs.map((config) => {
        const liveStart = resolveVineAnchor(config, "from", container);
        const liveEnd = resolveVineAnchor(config, "to", container);
        const existing = simulationRef.current.get(config.id);
        const startRest = existing?.startRest ?? liveStart;
        const endRest = existing?.endRest ?? liveEnd;
        const start = blendVineAnchor(startRest, liveStart, config.fromAttach);
        const end = blendVineAnchor(endRest, liveEnd, config.toAttach);
        const signature = JSON.stringify(config);
        const configChanged = existing?.signature !== signature;
        const pointer = pointerRef.current;
        const pointerNearby =
          config.pointerStrength > 0 &&
          pointer.active &&
          existing?.particles?.some(
            (particle) => Math.hypot(particle.x - pointer.x, particle.y - pointer.y) < 90,
          );
        const endpointMoved =
          !existing?.start ||
          Math.hypot(start.x - existing.start.x, start.y - existing.start.y) > 0.25 ||
          Math.hypot(end.x - existing.end.x, end.y - existing.end.y) > 0.25;

        if (
          existing?.asleep &&
          !endpointMoved &&
          !configChanged &&
          !pointerNearby &&
          Math.abs(config.wind) < 0.001
        ) {
          return existing.rendered;
        }

        const requiredCount = clampValue(Math.round(config.points), 4, 80);
        let particles =
          !configChanged && existing?.particles?.length === requiredCount
            ? existing.particles
            : createVineParticles(config, start, end);

        const delta = (time - lastTime) / 16.67;
        const segmentLength =
          Math.hypot(end.x - start.x, end.y - start.y) / Math.max(1, particles.length - 1);
        const gravity = config.gravity * 0.26 * delta;
        const windPhase = time * 0.00045 + config.seed;
        const wind = Math.sin(windPhase) * config.wind * 0.055 * delta;

        particles = particles.map((particle, index) => {
          if (index === 0) return { ...particle, x: start.x, y: start.y, px: start.x, py: start.y };
          if (index === particles.length - 1) return { ...particle, x: end.x, y: end.y, px: end.x, py: end.y };

          const t = index / (particles.length - 1);
          const windWeight = Math.sin(t * Math.PI);
          const vx = (particle.x - particle.px) * 0.955;
          const vy = (particle.y - particle.py) * 0.93;
          const pointerDx = particle.x - pointer.x;
          const pointerDy = particle.y - pointer.y;
          const pointerDistance = Math.hypot(pointerDx, pointerDy) || 1;
          const pointerStrength =
            config.pointerStrength > 0 && pointer.active && pointerDistance < 90
              ? ((90 - pointerDistance) / 90) * 0.28 * config.pointerStrength * delta
              : 0;
          return {
            x: particle.x + vx + wind * windWeight + (pointerDx / pointerDistance) * pointerStrength,
            y: particle.y + vy + gravity + (pointerDy / pointerDistance) * pointerStrength,
            px: particle.x,
            py: particle.y,
          };
        });

        for (let pass = 0; pass < config.iterations; pass += 1) {
          particles[0].x = start.x;
          particles[0].y = start.y;
          particles[particles.length - 1].x = end.x;
          particles[particles.length - 1].y = end.y;

          for (let index = 0; index < particles.length - 1; index += 1) {
            const current = particles[index];
            const next = particles[index + 1];
            const dx = next.x - current.x;
            const dy = next.y - current.y;
            const distance = Math.hypot(dx, dy) || 1;
            const correction = ((distance - segmentLength) / distance) * config.stiffness;
            const offsetX = dx * correction * 0.5;
            const offsetY = dy * correction * 0.5;

            if (index !== 0) {
              current.x += offsetX;
              current.y += offsetY;
            }

            if (index + 1 !== particles.length - 1) {
              next.x -= offsetX;
              next.y -= offsetY;
            }
          }
        }

        const settleFrames =
          !endpointMoved && !configChanged && !pointerNearby && Math.abs(config.wind) < 0.001
            ? (existing?.settleFrames ?? 0) + 1
            : 0;
        const rendered = {
          id: config.id,
          color: config.color,
          thickness: config.thickness,
          path: buildVinePath(particles),
          leaves: buildVineLeaves(particles, config),
          flowers: buildVineFlowers(particles, config),
        };

        simulationRef.current.set(config.id, {
          particles,
          startRest,
          endRest,
          start,
          end,
          signature,
          settleFrames,
          asleep: settleFrames > VINE_SLEEP_AFTER_FRAMES,
          rendered,
        });

        return rendered;
      });

      lastTime = time;
      if (!areRenderedVinesSame(renderedRef.current, nextRendered)) {
        renderedRef.current = nextRendered;
        setRenderedVines(nextRendered);
      }

      const allActiveVinesSleeping = activeConfigs.every((config) => {
        const simulation = simulationRef.current.get(config.id);
        return simulation?.asleep && Math.abs(config.wind) < 0.001;
      });
      scheduleUpdate(allActiveVinesSleeping && !pointerRef.current.active ? VINE_IDLE_FRAME_DELAY : 0);
    };

    scheduleUpdate();
    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(idleTimeoutId);
      document.removeEventListener("visibilitychange", updatePageVisibility);
      window.removeEventListener("pointermove", updatePointer);
      window.removeEventListener("pointerleave", clearPointer);
    };
  }, [configs]);

  return (
    <svg ref={containerRef} className="vine-layer" aria-hidden="true">
      {renderedVines.map((vine) => (
        <g key={vine.id}>
          <path
            className="vine-stem"
            d={vine.path}
            stroke={vineColors.vineColor}
            strokeWidth={vine.thickness}
          />
          {vine.leaves.map((leaf) => (
            <path
              key={leaf.id}
              className="vine-leaf"
              d={`M ${-leaf.attachOffset} 0 C ${leaf.size * 0.32 - leaf.attachOffset} ${-leaf.size * 0.5}, ${leaf.size * 0.88 - leaf.attachOffset} ${-leaf.size * 0.34}, ${leaf.size - leaf.attachOffset} 0 C ${leaf.size * 0.82 - leaf.attachOffset} ${leaf.size * 0.34}, ${leaf.size * 0.32 - leaf.attachOffset} ${leaf.size * 0.5}, ${-leaf.attachOffset} 0 Z`}
              fill={LEAF_FILL_COLOR}
              stroke={vineColors.leafStrokeColor}
              strokeWidth={2}
              transform={`translate(${leaf.x.toFixed(2)} ${leaf.y.toFixed(2)}) rotate(${leaf.angle.toFixed(2)})`}
            />
          ))}
          {vine.flowers.map((flower) => (
            <image
              key={flower.id}
              className="vine-flower"
              href="/document.svg"
              width={flower.size}
              height={flower.size * (21 / 23)}
              x={-flower.size / 2}
              y={-flower.size * (21 / 23)}
              transform={`translate(${flower.x.toFixed(2)} ${flower.y.toFixed(2)}) rotate(${flower.angle.toFixed(2)})`}
            />
          ))}
        </g>
      ))}
    </svg>
  );
}

function createVineWebGLRenderer(canvas) {
  const gl = canvas.getContext("webgl", {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
  });
  if (!gl) return null;

  const vertexShader = gl.createShader(gl.VERTEX_SHADER);
  gl.shaderSource(
    vertexShader,
    `
      attribute vec2 a_position;
      attribute vec4 a_color;
      uniform vec2 u_resolution;
      varying vec4 v_color;

      void main() {
        vec2 zeroToOne = a_position / u_resolution;
        vec2 clip = zeroToOne * 2.0 - 1.0;
        gl_Position = vec4(clip * vec2(1.0, -1.0), 0.0, 1.0);
        v_color = a_color;
      }
    `,
  );
  gl.compileShader(vertexShader);

  const fragmentShader = gl.createShader(gl.FRAGMENT_SHADER);
  gl.shaderSource(
    fragmentShader,
    `
      precision mediump float;
      varying vec4 v_color;

      void main() {
        gl_FragColor = v_color;
      }
    `,
  );
  gl.compileShader(fragmentShader);

  const program = gl.createProgram();
  gl.attachShader(program, vertexShader);
  gl.attachShader(program, fragmentShader);
  gl.linkProgram(program);

  const buffer = gl.createBuffer();
  const positionLocation = gl.getAttribLocation(program, "a_position");
  const colorLocation = gl.getAttribLocation(program, "a_color");
  const resolutionLocation = gl.getUniformLocation(program, "u_resolution");

  gl.enable(gl.BLEND);
  gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

  return {
    draw(vertices, width, height) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (vertices.length === 0) return;

      gl.useProgram(program);
      gl.uniform2f(resolutionLocation, width, height);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.DYNAMIC_DRAW);

      const stride = 6 * Float32Array.BYTES_PER_ELEMENT;
      gl.enableVertexAttribArray(positionLocation);
      gl.vertexAttribPointer(positionLocation, 2, gl.FLOAT, false, stride, 0);
      gl.enableVertexAttribArray(colorLocation);
      gl.vertexAttribPointer(colorLocation, 4, gl.FLOAT, false, stride, 2 * Float32Array.BYTES_PER_ELEMENT);
      gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 6);
    },
    destroy() {
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.deleteShader(vertexShader);
      gl.deleteShader(fragmentShader);
    },
  };
}

function pushVineVertex(vertices, point, color) {
  vertices.push(point.x, point.y, color.r, color.g, color.b, color.a);
}

function pushVineQuad(vertices, a, b, c, d, color) {
  pushVineVertex(vertices, a, color);
  pushVineVertex(vertices, b, color);
  pushVineVertex(vertices, c, color);
  pushVineVertex(vertices, a, color);
  pushVineVertex(vertices, c, color);
  pushVineVertex(vertices, d, color);
}

function pushVineTriangle(vertices, a, b, c, color) {
  pushVineVertex(vertices, a, color);
  pushVineVertex(vertices, b, color);
  pushVineVertex(vertices, c, color);
}

function pushVineStroke(vertices, points, thickness, color) {
  if (points.length < 2) return;
  const radius = Math.max(1, thickness / 2);

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    const length = Math.hypot(dx, dy) || 1;
    const nx = (-dy / length) * radius;
    const ny = (dx / length) * radius;
    pushVineQuad(
      vertices,
      { x: start.x + nx, y: start.y + ny },
      { x: end.x + nx, y: end.y + ny },
      { x: end.x - nx, y: end.y - ny },
      { x: start.x - nx, y: start.y - ny },
      color,
    );
  }
}

function pushVineLeaf(vertices, leaf, color) {
  const angle = (leaf.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const root = { x: -leaf.attachOffset, y: 0 };
  const tip = { x: leaf.size - leaf.attachOffset, y: 0 };
  const top = { x: leaf.size * 0.46 - leaf.attachOffset, y: -leaf.size * 0.46 };
  const bottom = { x: leaf.size * 0.46 - leaf.attachOffset, y: leaf.size * 0.46 };
  const transform = (point) => ({
    x: leaf.x + point.x * cos - point.y * sin,
    y: leaf.y + point.x * sin + point.y * cos,
  });

  pushVineTriangle(vertices, transform(root), transform(top), transform(tip), color);
  pushVineTriangle(vertices, transform(root), transform(tip), transform(bottom), color);
}

function pushVineFlower(vertices, flower, color) {
  const angle = (flower.angle * Math.PI) / 180;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const radius = flower.size * 0.42;
  const points = [
    { x: 0, y: -radius },
    { x: radius, y: 0 },
    { x: 0, y: radius },
    { x: -radius, y: 0 },
  ].map((point) => ({
    x: flower.x + point.x * cos - point.y * sin,
    y: flower.y + point.x * sin + point.y * cos,
  }));

  pushVineTriangle(vertices, points[0], points[1], points[2], color);
  pushVineTriangle(vertices, points[0], points[2], points[3], color);
}

function colorToWebGL(hex, alpha = 1) {
  const rgb = hexToRgb(hex) ?? { r: 88, g: 173, b: 140 };
  return {
    r: rgb.r / 255,
    g: rgb.g / 255,
    b: rgb.b / 255,
    a: alpha,
  };
}

function WebGLProceduralVines({ configs, colors = DEFAULT_VINE_GLOBAL_COLORS }) {
  const canvasRef = useRef(null);
  const simulationRef = useRef(new Map());
  const pointerRef = useRef({ active: false, x: 0, y: 0 });
  const pageVisibleRef = useRef(true);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    const renderer = createVineWebGLRenderer(canvas);
    if (!renderer) return undefined;

    let frameId = 0;
    let idleTimeoutId = 0;
    let lastTime = performance.now();
    let wasPageVisible = document.visibilityState !== "hidden";
    const vineColors = normalizeVineColors(colors);
    const stemColor = colorToWebGL(vineColors.vineColor);
    const leafColor = colorToWebGL(LEAF_FILL_COLOR);
    const flowerColor = colorToWebGL("#f7f7f7");

    const sizeCanvas = () => {
      const rect = canvas.getBoundingClientRect();
      const ratio = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.max(1, Math.round(rect.width * ratio));
      canvas.height = Math.max(1, Math.round(rect.height * ratio));
    };

    const scheduleUpdate = (delay = 0) => {
      if (delay > 0) {
        idleTimeoutId = window.setTimeout(() => {
          frameId = requestAnimationFrame(update);
        }, delay);
        return;
      }

      frameId = requestAnimationFrame(update);
    };

    const resetVineMotion = () => {
      pointerRef.current.active = false;
      simulationRef.current.forEach((simulation) => {
        if (!Array.isArray(simulation.particles)) return;
        simulation.particles = simulation.particles.map((particle) => ({
          ...particle,
          px: particle.x,
          py: particle.y,
        }));
        simulation.settleFrames = 0;
        simulation.asleep = false;
      });
    };

    const updatePageVisibility = () => {
      const isPageVisible = document.visibilityState !== "hidden";
      pageVisibleRef.current = isPageVisible;
      if (isPageVisible && !wasPageVisible) {
        lastTime = performance.now();
        resetVineMotion();
      }
      wasPageVisible = isPageVisible;
    };

    const updatePointer = (event) => {
      const rect = canvas.getBoundingClientRect();
      pointerRef.current = {
        active: true,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    };

    const clearPointer = () => {
      pointerRef.current.active = false;
    };

    const update = (time) => {
      const rect = canvas.getBoundingClientRect();
      if (!pageVisibleRef.current || rect.width <= 0 || rect.height <= 0) {
        lastTime = time;
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      const rawDelta = time - lastTime;
      if (rawDelta > 250) {
        lastTime = time;
        resetVineMotion();
      }

      const activeConfigs = configs.filter(isVineTriggerActive);
      if (activeConfigs.length === 0) {
        renderer.draw([], rect.width, rect.height);
        lastTime = time;
        scheduleUpdate(VINE_IDLE_FRAME_DELAY);
        return;
      }

      const vertices = [];
      const pointer = pointerRef.current;

      activeConfigs.forEach((config) => {
        const liveStart = resolveVineAnchor(config, "from", canvas);
        const liveEnd = resolveVineAnchor(config, "to", canvas);
        const existing = simulationRef.current.get(config.id);
        const startRest = existing?.startRest ?? liveStart;
        const endRest = existing?.endRest ?? liveEnd;
        const start = blendVineAnchor(startRest, liveStart, config.fromAttach);
        const end = blendVineAnchor(endRest, liveEnd, config.toAttach);
        const signature = JSON.stringify(config);
        const configChanged = existing?.signature !== signature;
        const pointerNearby =
          config.pointerStrength > 0 &&
          pointer.active &&
          existing?.particles?.some(
            (particle) => Math.hypot(particle.x - pointer.x, particle.y - pointer.y) < 90,
          );
        const endpointMoved =
          !existing?.start ||
          Math.hypot(start.x - existing.start.x, start.y - existing.start.y) > 0.25 ||
          Math.hypot(end.x - existing.end.x, end.y - existing.end.y) > 0.25;

        if (
          existing?.asleep &&
          !endpointMoved &&
          !configChanged &&
          !pointerNearby &&
          Math.abs(config.wind) < 0.001
        ) {
          pushVineStroke(vertices, existing.particles, config.thickness, stemColor);
          existing.leaves.forEach((leaf) => pushVineLeaf(vertices, leaf, leafColor));
          existing.flowers.forEach((flower) => pushVineFlower(vertices, flower, flowerColor));
          return;
        }

        const requiredCount = clampValue(Math.round(config.points), 4, 80);
        let particles =
          !configChanged && existing?.particles?.length === requiredCount
            ? existing.particles
            : createVineParticles(config, start, end);

        const delta = (time - lastTime) / 16.67;
        const segmentLength =
          Math.hypot(end.x - start.x, end.y - start.y) / Math.max(1, particles.length - 1);
        const gravity = config.gravity * 0.26 * delta;
        const windPhase = time * 0.00045 + config.seed;
        const wind = Math.sin(windPhase) * config.wind * 0.055 * delta;

        particles = particles.map((particle, index) => {
          if (index === 0) return { ...particle, x: start.x, y: start.y, px: start.x, py: start.y };
          if (index === particles.length - 1) return { ...particle, x: end.x, y: end.y, px: end.x, py: end.y };

          const t = index / (particles.length - 1);
          const windWeight = Math.sin(t * Math.PI);
          const vx = (particle.x - particle.px) * 0.955;
          const vy = (particle.y - particle.py) * 0.93;
          const pointerDx = particle.x - pointer.x;
          const pointerDy = particle.y - pointer.y;
          const pointerDistance = Math.hypot(pointerDx, pointerDy) || 1;
          const pointerStrength =
            config.pointerStrength > 0 && pointer.active && pointerDistance < 90
              ? ((90 - pointerDistance) / 90) * 0.28 * config.pointerStrength * delta
              : 0;

          return {
            x: particle.x + vx + wind * windWeight + (pointerDx / pointerDistance) * pointerStrength,
            y: particle.y + vy + gravity + (pointerDy / pointerDistance) * pointerStrength,
            px: particle.x,
            py: particle.y,
          };
        });

        for (let pass = 0; pass < config.iterations; pass += 1) {
          particles[0].x = start.x;
          particles[0].y = start.y;
          particles[particles.length - 1].x = end.x;
          particles[particles.length - 1].y = end.y;

          for (let index = 0; index < particles.length - 1; index += 1) {
            const current = particles[index];
            const next = particles[index + 1];
            const dx = next.x - current.x;
            const dy = next.y - current.y;
            const distance = Math.hypot(dx, dy) || 1;
            const correction = ((distance - segmentLength) / distance) * config.stiffness;
            const offsetX = dx * correction * 0.5;
            const offsetY = dy * correction * 0.5;

            if (index !== 0) {
              current.x += offsetX;
              current.y += offsetY;
            }

            if (index + 1 !== particles.length - 1) {
              next.x -= offsetX;
              next.y -= offsetY;
            }
          }
        }

        const leaves = buildVineLeaves(particles, config);
        const flowers = buildVineFlowers(particles, config);
        const settleFrames =
          !endpointMoved && !configChanged && !pointerNearby && Math.abs(config.wind) < 0.001
            ? (existing?.settleFrames ?? 0) + 1
            : 0;

        simulationRef.current.set(config.id, {
          particles,
          leaves,
          flowers,
          startRest,
          endRest,
          start,
          end,
          signature,
          settleFrames,
          asleep: settleFrames > VINE_SLEEP_AFTER_FRAMES,
        });

        pushVineStroke(vertices, particles, config.thickness, stemColor);
        leaves.forEach((leaf) => pushVineLeaf(vertices, leaf, leafColor));
        flowers.forEach((flower) => pushVineFlower(vertices, flower, flowerColor));
      });

      renderer.draw(vertices, rect.width, rect.height);
      lastTime = time;

      const allActiveVinesSleeping = activeConfigs.every((config) => {
        const simulation = simulationRef.current.get(config.id);
        return simulation?.asleep && Math.abs(config.wind) < 0.001;
      });
      scheduleUpdate(allActiveVinesSleeping && !pointerRef.current.active ? VINE_IDLE_FRAME_DELAY : 0);
    };

    sizeCanvas();
    const observer = new ResizeObserver(() => {
      sizeCanvas();
      resetVineMotion();
    });
    observer.observe(canvas);
    updatePageVisibility();
    document.addEventListener("visibilitychange", updatePageVisibility);
    window.addEventListener("pointermove", updatePointer, { passive: true });
    window.addEventListener("pointerleave", clearPointer);
    scheduleUpdate();

    return () => {
      cancelAnimationFrame(frameId);
      window.clearTimeout(idleTimeoutId);
      observer.disconnect();
      renderer.destroy();
      document.removeEventListener("visibilitychange", updatePageVisibility);
      window.removeEventListener("pointermove", updatePointer);
      window.removeEventListener("pointerleave", clearPointer);
    };
  }, [configs, colors]);

  return <canvas ref={canvasRef} className="vine-layer vine-layer-webgl" aria-hidden="true" />;
}

function VineNumberField({ label, value, min, max, step = 0.01, onChange }) {
  return (
    <div className="vine-dev-row">
      <label>{label}</label>
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(readNumber(event.target.value, value))}
      />
    </div>
  );
}

function VineDevPanel({ configs, setConfigs, colors, setColors }) {
  const [hidden, setHidden] = useState(true);
  const [selectedId, setSelectedId] = useState(configs[0]?.id ?? "");
  const [message, setMessage] = useState("");
  const vineColors = normalizeVineColors(colors);
  const selectedConfig = configs.find((config) => config.id === selectedId) ?? configs[0];

  const updateSelected = (patch) => {
    setConfigs((currentConfigs) =>
      currentConfigs.map((config) =>
        config.id === selectedConfig.id ? { ...config, ...patch } : config,
      ),
    );
  };

  const updateGlobalColors = (patch) => {
    setColors((currentColors) => normalizeVineColors({ ...currentColors, ...patch }));
  };

  const duplicateSelected = () => {
    const nextIndex = configs.length + 1;
    const nextSeed = Math.floor(seededNoise(selectedConfig.seed + Date.now(), nextIndex) * 100000);
    const nextConfig = {
      ...selectedConfig,
      id: `vine-${Date.now()}`,
      label: `Vine ${nextIndex}`,
      toY: clampValue(selectedConfig.toY + 0.12, 0, 1.2),
      leaves: clampValue(Math.round(selectedConfig.leaves + (nextIndex % 2 === 0 ? 2 : -1)), 0, 24),
      seed: nextSeed,
      gravity: clampValue(selectedConfig.gravity + 0.12, -1, 2),
    };
    setConfigs((currentConfigs) => [...currentConfigs, nextConfig]);
    setSelectedId(nextConfig.id);
  };

  const resetSelected = () =>
    updateSelected({
      ...DEFAULT_VINE_CONFIG,
      id: selectedConfig.id,
      label: selectedConfig.label,
    });

  const randomizeSelected = () => {
    updateSelected({
      seed: Math.floor(Math.random() * 100000),
      leaves: Math.floor(3 + Math.random() * 10),
    });
  };

  const applyToCode = async () => {
    try {
      const response = await fetch("/__vine-dev/apply-configs", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ configs, colors: vineColors }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not update vine settings");
      }
      setMessage(`Saved ${result.count} vine settings`);
    } catch (error) {
      setMessage(`${error.message}. Is Vite dev server running?`);
    }
  };

  if (hidden) {
    return (
      <button className="vine-dev-tab" type="button" onClick={() => setHidden(false)}>
        Vines
      </button>
    );
  }

  return (
    <aside className="vine-dev-panel" aria-label="Procedural vine editor" data-lenis-prevent>
      <div className="vine-dev-header">
        <div>
          <strong>Vines</strong>
          <span>Physics path editor</span>
        </div>
        <button type="button" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>

      <div className="vine-dev-group">
        <span>Global colors</span>
        <div className="vine-dev-row">
          <label>Vines</label>
          <input
            type="color"
            value={vineColors.vineColor}
            onChange={(event) => updateGlobalColors({ vineColor: event.target.value })}
          />
        </div>
        <div className="vine-dev-row">
          <label>Leaf stroke</label>
          <input
            type="color"
            value={vineColors.leafStrokeColor}
            onChange={(event) => updateGlobalColors({ leafStrokeColor: event.target.value })}
          />
        </div>
      </div>

      <div className="vine-dev-row">
        <label>Vine</label>
        <select value={selectedConfig.id} onChange={(event) => setSelectedId(event.target.value)}>
          {configs.map((config) => (
            <option key={config.id} value={config.id}>
              {config.label}
            </option>
          ))}
        </select>
      </div>

      <div className="vine-dev-actions">
        <button type="button" onClick={duplicateSelected}>
          Duplicate
        </button>
        <button type="button" onClick={randomizeSelected}>
          Seed
        </button>
        <button type="button" onClick={resetSelected}>
          Reset
        </button>
        <button type="button" onClick={applyToCode}>
          Apply to code
        </button>
      </div>

      <div className="vine-dev-group">
        <span>Trigger</span>
        <div className="vine-dev-row">
          <label>Selector</label>
          <input
            type="text"
            value={selectedConfig.triggerSelector}
            onChange={(event) => updateSelected({ triggerSelector: event.target.value })}
          />
        </div>
        <VineNumberField
          label="Visible"
          value={selectedConfig.triggerThreshold}
          min={0}
          max={1}
          onChange={(triggerThreshold) => updateSelected({ triggerThreshold })}
        />
      </div>

      <div className="vine-dev-group">
        <span>A point</span>
        <div className="vine-dev-row">
          <label>Mode</label>
          <select value={selectedConfig.fromMode} onChange={(event) => updateSelected({ fromMode: event.target.value })}>
            <option value="selector">Div selector</option>
            <option value="viewport">Screen</option>
          </select>
        </div>
        <div className="vine-dev-row">
          <label>Selector</label>
          <input
            type="text"
            value={selectedConfig.fromSelector}
            onChange={(event) => updateSelected({ fromSelector: event.target.value })}
          />
        </div>
        <VineNumberField label="X" value={selectedConfig.fromX} min={-0.5} max={1.5} onChange={(fromX) => updateSelected({ fromX })} />
        <VineNumberField label="Y" value={selectedConfig.fromY} min={-0.5} max={1.5} onChange={(fromY) => updateSelected({ fromY })} />
        <VineNumberField label="Attach %" value={selectedConfig.fromAttach} min={0} max={100} step={1} onChange={(fromAttach) => updateSelected({ fromAttach })} />
      </div>

      <div className="vine-dev-group">
        <span>B point</span>
        <div className="vine-dev-row">
          <label>Mode</label>
          <select value={selectedConfig.toMode} onChange={(event) => updateSelected({ toMode: event.target.value })}>
            <option value="viewport">Screen</option>
            <option value="selector">Div selector</option>
          </select>
        </div>
        <div className="vine-dev-row">
          <label>Selector</label>
          <input
            type="text"
            value={selectedConfig.toSelector}
            onChange={(event) => updateSelected({ toSelector: event.target.value })}
          />
        </div>
        <VineNumberField label="X" value={selectedConfig.toX} min={-0.5} max={1.5} onChange={(toX) => updateSelected({ toX })} />
        <VineNumberField label="Y" value={selectedConfig.toY} min={-0.5} max={1.5} onChange={(toY) => updateSelected({ toY })} />
        <VineNumberField label="Attach %" value={selectedConfig.toAttach} min={0} max={100} step={1} onChange={(toAttach) => updateSelected({ toAttach })} />
      </div>

      <div className="vine-dev-group">
        <span>Rope</span>
        <VineNumberField label="Points" value={selectedConfig.points} min={4} max={80} step={1} onChange={(points) => updateSelected({ points })} />
        <VineNumberField label="Stiffness" value={selectedConfig.stiffness} min={0.1} max={1} onChange={(stiffness) => updateSelected({ stiffness })} />
        <VineNumberField label="Sag" value={selectedConfig.sag} min={-1} max={1.5} onChange={(sag) => updateSelected({ sag })} />
        <VineNumberField label="Gravity" value={selectedConfig.gravity} min={-1} max={2} onChange={(gravity) => updateSelected({ gravity })} />
        <VineNumberField label="Mouse strength" value={selectedConfig.pointerStrength} min={0} max={5} onChange={(pointerStrength) => updateSelected({ pointerStrength })} />
        <VineNumberField label="Thickness" value={selectedConfig.thickness} min={1} max={24} step={1} onChange={(thickness) => updateSelected({ thickness })} />
        <VineNumberField label="Leaves" value={selectedConfig.leaves} min={0} max={24} step={1} onChange={(leaves) => updateSelected({ leaves })} />
        <VineNumberField label="Leaf size" value={selectedConfig.leafSize} min={4} max={60} step={1} onChange={(leafSize) => updateSelected({ leafSize })} />
        <VineNumberField label="Leaf start" value={selectedConfig.leafStart} min={0} max={1} onChange={(leafStart) => updateSelected({ leafStart })} />
        <VineNumberField label="Leaf end" value={selectedConfig.leafEnd} min={0} max={1} onChange={(leafEnd) => updateSelected({ leafEnd })} />
        <VineNumberField label="Leaf jitter" value={selectedConfig.leafJitter} min={0} max={0.5} onChange={(leafJitter) => updateSelected({ leafJitter })} />
        <VineNumberField label="Leaf offset" value={selectedConfig.leafOffset} min={-80} max={80} step={1} onChange={(leafOffset) => updateSelected({ leafOffset })} />
        <VineNumberField label="Leaf angle" value={selectedConfig.leafAngle} min={0} max={180} step={1} onChange={(leafAngle) => updateSelected({ leafAngle })} />
        <VineNumberField label="Leaf attach" value={selectedConfig.leafAttach} min={-1} max={1} onChange={(leafAttach) => updateSelected({ leafAttach })} />
        <VineNumberField label="Seed" value={selectedConfig.seed} min={0} max={100000} step={1} onChange={(seed) => updateSelected({ seed })} />

      </div>

      <div className="vine-dev-group">
        <span>Flowers</span>
        <VineNumberField label="Amount" value={selectedConfig.flowers} min={0} max={24} step={1} onChange={(flowers) => updateSelected({ flowers })} />
        <VineNumberField label="Size" value={selectedConfig.flowerSize} min={4} max={100} step={1} onChange={(flowerSize) => updateSelected({ flowerSize })} />
        <VineNumberField label="Start" value={selectedConfig.flowerStart} min={0} max={1} onChange={(flowerStart) => updateSelected({ flowerStart })} />
        <VineNumberField label="End" value={selectedConfig.flowerEnd} min={0} max={1} onChange={(flowerEnd) => updateSelected({ flowerEnd })} />
        <VineNumberField label="Jitter" value={selectedConfig.flowerJitter} min={0} max={0.5} onChange={(flowerJitter) => updateSelected({ flowerJitter })} />
        <VineNumberField label="Offset" value={selectedConfig.flowerOffset} min={-80} max={80} step={1} onChange={(flowerOffset) => updateSelected({ flowerOffset })} />
        <VineNumberField label="Angle" value={selectedConfig.flowerAngle} min={-180} max={180} step={1} onChange={(flowerAngle) => updateSelected({ flowerAngle })} />
      </div>
      {message ? <p className="vine-dev-message">{message}</p> : null}
    </aside>
  );
}

const TICKER_LOGOS = [
  { src: "/logo-black-2.svg", alt: "PIG GY", className: "logo-ticker-black" },
  { src: "/logo-sheepy.svg", alt: "Sheepy", className: "logo-ticker-sheepy" },
  { src: "/logo-nude-crock.svg", alt: "Nude Crock", className: "logo-ticker-nude-crock" },
  { src: "/logo-metafy.svg", alt: "Metafy", className: "logo-ticker-metafy" },
];

function LogoTickerGroup({ hidden = false }) {
  return (
    <div className="logo-ticker-group" aria-hidden={hidden || undefined}>
      {TICKER_LOGOS.map((logo) => (
        <div className="logo-ticker-slot" key={logo.src}>
          <img className={logo.className} src={logo.src} alt={hidden ? "" : logo.alt} />
        </div>
      ))}
    </div>
  );
}

function LogoTicker() {
  return (
    <div className="logo-ticker" aria-label="Client logos">
      <div className="logo-ticker-track">
        <LogoTickerGroup />
        {Array.from({ length: 5 }, (_, index) => (
          <LogoTickerGroup key={index} hidden />
        ))}
      </div>
    </div>
  );
}

const BOOK_EASING_OPTIONS = [
  "ease",
  "ease-in-out",
  "cubic-bezier(0.22, 0.61, 0.36, 1)",
  "cubic-bezier(0.65, 0, 0.35, 1)",
  "linear",
];

const BOOK_CONTENT_TYPES = ["image", "rive"];

const BOOK_RIVE_FIT_OPTIONS = [
  "contain",
  "cover",
  "fill",
  "fitWidth",
  "fitHeight",
  "none",
];

const BOOK_RIVE_ALIGNMENT_OPTIONS = [
  "center",
  "topCenter",
  "bottomCenter",
  "centerLeft",
  "centerRight",
];

const BOOK_RIVE_FIT_MAP = {
  contain: Fit.Contain,
  cover: Fit.Cover,
  fill: Fit.Fill,
  fitWidth: Fit.FitWidth,
  fitHeight: Fit.FitHeight,
  none: Fit.None,
};

const BOOK_RIVE_ALIGNMENT_MAP = {
  center: Alignment.Center,
  topCenter: Alignment.TopCenter,
  bottomCenter: Alignment.BottomCenter,
  centerLeft: Alignment.CenterLeft,
  centerRight: Alignment.CenterRight,
};

function normalizeBookPage(page, index = 0) {
  const contentType = BOOK_CONTENT_TYPES.includes(page?.contentType)
    ? page.contentType
    : "image";
  return {
    id: page?.id || `page-${index + 1}`,
    label: page?.label || `Page ${index + 1}`,
    contentType,
    imageUrl: page?.imageUrl || "",
    backgroundPosition: page?.backgroundPosition || "center center",
    backgroundColor: page?.backgroundColor || "#ffffff",
    riveUrl: page?.riveUrl || "",
    riveArtboard: page?.riveArtboard || "",
    riveStateMachine: page?.riveStateMachine || "",
    riveFit: BOOK_RIVE_FIT_OPTIONS.includes(page?.riveFit) ? page.riveFit : "contain",
    riveAlignment: BOOK_RIVE_ALIGNMENT_OPTIONS.includes(page?.riveAlignment)
      ? page.riveAlignment
      : "center",
    riveWidth: readNumber(page?.riveWidth, 100),
    riveHeight: readNumber(page?.riveHeight, 100),
    riveX: readNumber(page?.riveX, 0),
    riveY: readNumber(page?.riveY, 0),
    riveVersion: page?.riveVersion || "",
    riveInteractive: page?.riveInteractive !== false,
    alt: page?.alt || page?.label || `Page ${index + 1}`,
  };
}

function normalizeBookConfig(config) {
  const pages = Array.isArray(config?.pages) ? config.pages.map(normalizeBookPage) : [];
  return {
    pages: pages.length ? pages : [normalizeBookPage(null, 0), normalizeBookPage(null, 1)],
    pageWidth: readNumber(config?.pageWidth, 360),
    pageRatio: readNumber(config?.pageRatio, 0.75),
    bookScale: readNumber(config?.bookScale, 1),
    perspective: readNumber(config?.perspective, 1600),
    tiltX: readNumber(config?.tiltX, 12),
    flipDuration: readNumber(config?.flipDuration, 1100),
    turnUnlockDelay: readNumber(config?.turnUnlockDelay, 0),
    easing: config?.easing || "cubic-bezier(0.22, 0.61, 0.36, 1)",
    hoverLiftAngle: readNumber(config?.hoverLiftAngle, 10),
    lockedDuringTurn: config?.lockedDuringTurn !== false,
  };
}

function padBookPages(pages) {
  return pages.length % 2 === 0
    ? pages
    : [
        ...pages,
        {
          id: "generated-blank-back",
          label: "Blank back",
          contentType: "image",
          imageUrl: "",
          backgroundPosition: "center center",
          backgroundColor: "#ffffff",
          riveWidth: 100,
          riveHeight: 100,
          riveX: 0,
          riveY: 0,
          riveVersion: "",
          riveInteractive: true,
          alt: "Blank back page",
        },
      ];
}

function SlicePiece({ source, sourceWidth, sourceHeight, sx, sy, sw, sh, x, y, width, height, modeX, modeY }) {
  if (sw <= 0 || sh <= 0 || width <= 0 || height <= 0) return null;
  const patternId = `slice-pattern-${Math.round(sx)}-${Math.round(sy)}-${Math.round(sw)}-${Math.round(sh)}-${Math.round(width)}-${Math.round(height)}-${modeX}-${modeY}`;
  const tileWidth = modeX === "repeat" ? sw : width;
  const tileHeight = modeY === "repeat" ? sh : height;

  if (modeX === "repeat" || modeY === "repeat") {
    return (
      <g>
        <defs>
          <pattern
            id={patternId}
            patternUnits="userSpaceOnUse"
            x={x}
            y={y}
            width={tileWidth}
            height={tileHeight}
          >
            <svg
              x="0"
              y="0"
              width={tileWidth}
              height={tileHeight}
              viewBox={`0 0 ${sw} ${sh}`}
              preserveAspectRatio="none"
              overflow="hidden"
            >
              <image
                href={source}
                x={-sx}
                y={-sy}
                width={sourceWidth}
                height={sourceHeight}
                preserveAspectRatio="none"
              />
            </svg>
          </pattern>
        </defs>
        <rect x={x} y={y} width={width} height={height} fill={`url(#${patternId})`} />
      </g>
    );
  }

  return (
    <svg
      x={x}
      y={y}
      width={width}
      height={height}
      viewBox={`0 0 ${sw} ${sh}`}
      preserveAspectRatio="none"
      overflow="hidden"
    >
      <image
        href={source}
        x={-sx}
        y={-sy}
        width={sourceWidth}
        height={sourceHeight}
        preserveAspectRatio="none"
      />
    </svg>
  );
}

function SlicedBorderDecoration({ config, setConfig, guidesVisible, editBreakpointId = "base" }) {
  const svgRef = useRef(null);
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 0 : window.innerWidth));
  const normalized = getSliceVariantForWidth(config, viewportWidth, guidesVisible ? editBreakpointId : "base");
  const [parentSize, setParentSize] = useState({ width: normalized.width, height: normalized.height });
  const renderWidth =
    normalized.horizontalConstraint === "stretch"
      ? Math.max(1, parentSize.width - normalized.left - normalized.right)
      : normalized.width;
  const renderHeight =
    normalized.verticalConstraint === "stretch"
      ? Math.max(1, parentSize.height - normalized.top - normalized.bottom)
      : normalized.height;
  const sourceColumnRanges = buildSliceRanges(normalized.xGuides, normalized.sourceWidth);
  const sourceRowRanges = buildSliceRanges(normalized.yGuides, normalized.sourceHeight);
  const destinationColumnRanges = distributeSliceRanges(sourceColumnRanges, normalized.columnModes, renderWidth);
  const destinationRowRanges = distributeSliceRanges(sourceRowRanges, normalized.rowModes, renderHeight);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;

    const updateViewportWidth = () => {
      setViewportWidth(window.innerWidth);
    };

    window.addEventListener("resize", updateViewportWidth);
    updateViewportWidth();

    return () => window.removeEventListener("resize", updateViewportWidth);
  }, []);

  useEffect(() => {
    const element = svgRef.current;
    const parent = element?.parentElement;
    if (!parent || typeof ResizeObserver === "undefined") return undefined;

    const updateParentSize = () => {
      const rect = parent.getBoundingClientRect();
      setParentSize({ width: rect.width, height: rect.height });
    };
    const observer = new ResizeObserver(updateParentSize);
    observer.observe(parent);
    updateParentSize();

    return () => observer.disconnect();
  }, []);
  const updateGuide = (axis, guideIndex, event) => {
    const svg = svgRef.current;
    if (!svg) return;

    const point = svg.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    const localPoint = point.matrixTransform(svg.getScreenCTM().inverse());
    const nextConfig = { ...normalized };

    if (axis === "x") {
      nextConfig.xGuides = normalized.xGuides.map((guide, index) =>
        index === guideIndex ? clampValue((localPoint.x / renderWidth) * normalized.sourceWidth, 1, normalized.sourceWidth - 1) : guide,
      );
    } else {
      nextConfig.yGuides = normalized.yGuides.map((guide, index) =>
        index === guideIndex ? clampValue((localPoint.y / renderHeight) * normalized.sourceHeight, 1, normalized.sourceHeight - 1) : guide,
      );
    }

    setConfig((currentConfig) => updateSliceVariant(currentConfig, editBreakpointId, nextConfig));
  };
  const startGuideDrag = (axis, guideIndex, event) => {
    event.preventDefault();
    event.stopPropagation();

    const onPointerMove = (moveEvent) => {
      moveEvent.preventDefault();
      updateGuide(axis, guideIndex, moveEvent);
    };
    const onPointerUp = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.documentElement.classList.remove("slice-guide-dragging");
    };

    document.documentElement.classList.add("slice-guide-dragging");
    updateGuide(axis, guideIndex, event);
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  return (
    <svg
      ref={svgRef}
      className={`section-2-decoration section-2-border-top-right sliced-border-decoration${
        guidesVisible ? " is-editing" : ""
      }`}
      width={renderWidth}
      height={renderHeight}
      viewBox={`0 0 ${renderWidth} ${renderHeight}`}
      style={{
        ...getSlicePositionStyle(normalized),
      }}
      aria-hidden="true"
    >
      {sourceRowRanges.flatMap((sourceRow, rowIndex) =>
        sourceColumnRanges.map((sourceColumn, columnIndex) => (
          <SlicePiece
            key={`${rowIndex}-${columnIndex}`}
            source={normalized.source}
            sourceWidth={normalized.sourceWidth}
            sourceHeight={normalized.sourceHeight}
            sx={sourceColumn.start}
            sy={sourceRow.start}
            sw={sourceColumn.size}
            sh={sourceRow.size}
            x={destinationColumnRanges[columnIndex].start}
            y={destinationRowRanges[rowIndex].start}
            width={destinationColumnRanges[columnIndex].size}
            height={destinationRowRanges[rowIndex].size}
            modeX={normalized.columnModes[columnIndex]}
            modeY={normalized.rowModes[rowIndex]}
          />
        )),
      )}
      {guidesVisible ? (
        <g className="sliced-border-guides" vectorEffect="non-scaling-stroke">
          {normalized.xGuides.map((guide, index) => (
            <React.Fragment key={`x-${index}`}>
              <line className="slice-guide-line" x1={(guide / normalized.sourceWidth) * renderWidth} y1="0" x2={(guide / normalized.sourceWidth) * renderWidth} y2={renderHeight} />
              <line
                className="slice-guide-hit slice-guide-hit-x"
                x1={(guide / normalized.sourceWidth) * renderWidth}
                y1="0"
                x2={(guide / normalized.sourceWidth) * renderWidth}
                y2={renderHeight}
                onPointerDown={(event) => startGuideDrag("x", index, event)}
              />
            </React.Fragment>
          ))}
          {normalized.yGuides.map((guide, index) => (
            <React.Fragment key={`y-${index}`}>
              <line className="slice-guide-line" x1="0" y1={(guide / normalized.sourceHeight) * renderHeight} x2={renderWidth} y2={(guide / normalized.sourceHeight) * renderHeight} />
              <line
                className="slice-guide-hit slice-guide-hit-y"
                x1="0"
                y1={(guide / normalized.sourceHeight) * renderHeight}
                x2={renderWidth}
                y2={(guide / normalized.sourceHeight) * renderHeight}
                onPointerDown={(event) => startGuideDrag("y", index, event)}
              />
            </React.Fragment>
          ))}
        </g>
      ) : null}
    </svg>
  );
}

function FlipBook({ config }) {
  const normalized = useMemo(() => normalizeBookConfig(config), [config]);
  const pages = useMemo(() => padBookPages(normalized.pages), [normalized.pages]);
  const sheets = useMemo(
    () =>
      Array.from({ length: Math.ceil(pages.length / 2) }, (_, index) => ({
        id: `sheet-${pages[index * 2]?.id || index}`,
        index,
        front: pages[index * 2],
        frontPageNumber: index * 2 + 1,
        back: pages[index * 2 + 1],
        backPageNumber: index * 2 + 2,
      })),
    [pages],
  );
  const [currentSpreadIndex, setCurrentSpreadIndex] = useState(0);
  const [turning, setTurning] = useState(false);
  const [animatingSheetIndex, setAnimatingSheetIndex] = useState(null);
  const unlockTimerRef = useRef(null);
  const animationTimerRef = useRef(null);

  useEffect(() => {
    setCurrentSpreadIndex((current) => clampValue(current, 0, sheets.length));
  }, [sheets.length]);

  useEffect(
    () => () => {
      if (unlockTimerRef.current) {
        window.clearTimeout(unlockTimerRef.current);
      }
      if (animationTimerRef.current) {
        window.clearTimeout(animationTimerRef.current);
      }
    },
    [],
  );

  const turnPage = (direction) => {
    if (normalized.lockedDuringTurn && turning) return;
    if (direction === "forward" && currentSpreadIndex >= sheets.length) return;
    if (direction === "backward" && currentSpreadIndex <= 0) return;

    if (unlockTimerRef.current) {
      window.clearTimeout(unlockTimerRef.current);
    }
    if (animationTimerRef.current) {
      window.clearTimeout(animationTimerRef.current);
    }

    const unlockDelay = normalized.lockedDuringTurn
      ? clampValue(normalized.turnUnlockDelay, 0, normalized.flipDuration)
      : 0;
    const nextSheetIndex = direction === "forward" ? currentSpreadIndex : currentSpreadIndex - 1;
    setTurning(unlockDelay > 0);
    setAnimatingSheetIndex(nextSheetIndex);
    setCurrentSpreadIndex((current) =>
      direction === "forward"
        ? clampValue(current + 1, 0, sheets.length)
        : clampValue(current - 1, 0, sheets.length),
    );
    unlockTimerRef.current = window.setTimeout(() => {
      setTurning(false);
      unlockTimerRef.current = null;
    }, unlockDelay);
    animationTimerRef.current = window.setTimeout(() => {
      setAnimatingSheetIndex(null);
      animationTimerRef.current = null;
    }, normalized.flipDuration);
  };

  const pageHeight = normalized.pageWidth * normalized.pageRatio;
  const bookStyle = {
    "--book-page-width": `${normalized.pageWidth}px`,
    "--book-page-height": `${pageHeight}px`,
    "--book-page-ratio": normalized.pageRatio,
    "--book-scale": normalized.bookScale,
    "--book-perspective": `${normalized.perspective}px`,
    "--book-tilt-x": `${normalized.tiltX}deg`,
    "--book-flip-duration": `${normalized.flipDuration}ms`,
    "--book-easing": normalized.easing,
    "--book-hover-angle": `${normalized.hoverLiftAngle}deg`,
    "--book-hover-forward-angle": `${-normalized.hoverLiftAngle}deg`,
    "--book-hover-backward-angle": `${-180 + normalized.hoverLiftAngle}deg`,
  };

  return (
    <div className="book-shell" style={bookStyle}>
      <div className="book-composition">
        <div className="book-decoration-layer" aria-hidden="true">
          <img
            className="book-gold-corner book-gold-corner-top-left"
            src="/gold-1.svg"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-top-right"
            src="/gold-1.svg"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-bottom-left"
            src="/gold-2.svg"
            alt=""
          />
          <img
            className="book-gold-corner book-gold-corner-bottom-right"
            src="/gold-2.svg"
            alt=""
          />
          <div className="book-stage-backplate" />
          <div className="decoration-book decoration-book-left" />
          <div className="decoration-book decoration-book-top" />
          <div className="decoration-book decoration-book-right" />
          <div className="decoration-book decoration-book-bottom" />
          <div className="decoration-book decoration-book-bottom-2" />
          <div className="decoration-book decoration-book-bottom-3" />
        </div>
        <div className="book-stage" aria-label="Flip book">
          <div className="book-stage-group book-stage-group-left" aria-hidden="true">
            <div className="book-skill-layout">
              <div className="book-skill-art book-skill-art-chapter">
                <img src="/book-skill-chapter.svg" alt="" />
              </div>
              <div className="book-skill-art book-skill-art-list">
                <img src="/book-skill-list.svg" alt="" />
              </div>
              <div className="book-skill-art book-skill-art-imagery">
                <img src="/book-skill-imagery.svg" alt="" />
              </div>
            </div>
          </div>
          <div className="book-stage-group book-stage-group-right" aria-hidden="true" />
          {sheets.map((sheet, index) => {
            const flipped = index < currentSpreadIndex;
            const activeForward = index === currentSpreadIndex;
            const activeBackward = index === currentSpreadIndex - 1;
            const interactive = !turning && (activeForward || activeBackward);
            const zIndex = flipped ? index + 1 : sheets.length - index + sheets.length;
            const direction = activeForward ? "forward" : "backward";

            return (
              <button
                key={sheet.id}
                className={[
                  "book-sheet",
                  flipped ? "is-flipped" : "",
                  activeForward ? "is-active-forward" : "",
                  activeBackward ? "is-active-backward" : "",
                  animatingSheetIndex === index ? "is-animating" : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                type="button"
                disabled={!interactive}
                style={{ zIndex }}
                onClick={interactive ? () => turnPage(direction) : undefined}
                aria-label={activeForward ? "Flip page forward" : "Flip page backward"}
              >
                <BookFace
                  className="book-face book-face-front"
                  page={sheet.front}
                  pageNumber={sheet.frontPageNumber}
                  side="front"
                />
                <BookFace
                  className="book-face book-face-back"
                  page={sheet.back}
                  pageNumber={sheet.backPageNumber}
                  side="back"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function BookFace({ className, page, pageNumber, side }) {
  const contentType = page?.contentType || "image";
  const hasImage = contentType === "image" && Boolean(page?.imageUrl);
  const showVectorBenderUi = pageNumber === 1 && side === "front";
  const showPageSaverFront = pageNumber === 3 && side === "front";
  const showPageSaverBack = pageNumber === 4 && side === "back";
  const showPageSaver = showPageSaverFront || showPageSaverBack;
  const handleRockMetafyEnter = showVectorBenderUi ? () => setRockMetafyHoverState(true) : undefined;
  const handleRockMetafyLeave = showVectorBenderUi ? () => setRockMetafyHoverState(false) : undefined;

  return (
    <div
      className={[
        className,
        "book-page",
        `book-page-${pageNumber}`,
        `book-page-${side}`,
        `book-page-${side}-${pageNumber}`,
        hasImage ? "has-image" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{
        backgroundImage: hasImage ? `url("${page.imageUrl}")` : undefined,
      }}
      aria-label={page?.alt || page?.label}
      onPointerEnter={handleRockMetafyEnter}
      onPointerLeave={handleRockMetafyLeave}
      onFocus={handleRockMetafyEnter}
      onBlur={handleRockMetafyLeave}
    >
      {showVectorBenderUi ? <VectorBenderPageUi /> : null}
      {showPageSaver ? <PageSaverDecoration side={showPageSaverBack ? "back" : "front"} /> : null}
      {!showVectorBenderUi && !hasImage ? <div className="book-page-label">{page?.label}</div> : null}
    </div>
  );
}

function PageSaverDecoration({ side = "front" }) {
  return (
    <div className={`book-page-saver book-page-saver-${side}`} aria-hidden="true">
      <img src="/page-saver.svg" alt="" />
    </div>
  );
}

function VectorBenderPageUi() {
  const illustrationRows = Array.from({ length: 7 }, (_, index) => index);

  return (
    <div className="vector-bender-page-ui" aria-label="VectorBender static page UI">
      <div className="vector-bender-meta-row vector-bender-meta-row-top">
        <span>Hover over to the illustrations</span>
        <span className="vector-bender-dots" aria-hidden="true" />
        <span>999</span>
      </div>
      <div className="vector-bender-illustration-panel illustration-panel" aria-hidden="true">
        <div className="carousel-track vector-bender-carousel-track">
          {illustrationRows.map((row) => (
            <p className="vector-bender-word-row" key={row} style={{ "--row-index": row }}>
              ILLUSTRATIONS
            </p>
          ))}
        </div>
        <RockMetafyRive />
      </div>
      <div className="vector-bender-meta-row">
        <span>Illustration made by</span>
        <span className="vector-bender-dots" aria-hidden="true" />
        <span className="vector-bender-link">Metafy</span>
      </div>
      <div className="vector-bender-meta-row">
        <span>Animation made by</span>
        <span className="vector-bender-dots" aria-hidden="true" />
        <span className="vector-bender-link">Me of course</span>
      </div>
    </div>
  );
}

function RockMetafyRive() {
  const wrapperRef = useRef(null);
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return undefined;

    let riveInstance;
    let observer;
    let visibilityCleanup;
    const riveSrc = `${import.meta.env.BASE_URL}rock-metafy.riv`;
    const visibilityTarget = wrapperRef.current || canvas;

    const sizeCanvas = () => {
      riveInstance?.resizeDrawingSurfaceToCanvas(getCanvasRenderRatio());
    };

    sizeCanvas();
    riveInstance = new Rive({
      src: riveSrc,
      canvas,
      artboard: "Rock-2",
      stateMachines: "Interaction",
      autoplay: true,
      autoBind: true,
      shouldDisableRiveListeners: true,
      layout: new Layout({
        fit: Fit.Contain,
        alignment: Alignment.Center,
      }),
      onLoad: () => {
        sizeCanvas();
        riveInstance.resizeDrawingSurfaceToCanvas(getCanvasRenderRatio());
        setRivePlayback(riveInstance, isElementVisibleInViewport(visibilityTarget) && !document.hidden);

        const controller = createRiveController(riveInstance);
        if (riveInstance.viewModelCount > 0) {
          controller.bindViewModel("ViewModel1");
          controller.setProperty("booleanProperty", window.rockMetafyHoverState ?? false);
        }
        window.rockMetafyRive = controller;
        window.dispatchEvent(new CustomEvent("rock-metafy-rive-ready"));
      },
      onLoadError: (error) => {
        console.error("Failed to load rock-metafy.riv", error);
      },
    });

    observer = new ResizeObserver(sizeCanvas);
    observer.observe(canvas);
    visibilityCleanup = observeRiveVisibility(visibilityTarget, () => riveInstance);

    return () => {
      observer?.disconnect();
      visibilityCleanup?.();
      if (window.rockMetafyRive?.rive === riveInstance) {
        delete window.rockMetafyRive;
      }
      riveInstance?.cleanup();
    };
  }, []);

  return (
    <div ref={wrapperRef} className="vector-bender-rive-wrap">
      <canvas ref={canvasRef} className="vector-bender-rive-canvas" />
    </div>
  );
}

function getBookRiveMetadata(rive) {
  const viewModels = Array.from({ length: rive?.viewModelCount || 0 }, (_, index) => {
    const viewModel = rive.viewModelByIndex(index);
    if (!viewModel) return null;
    return {
      name: viewModel.name,
      instanceCount: viewModel.instanceCount,
      instanceNames: viewModel.instanceNames || [],
      properties: Array.isArray(viewModel.properties)
        ? viewModel.properties.map((property) => property.name)
        : [],
    };
  }).filter(Boolean);
  const artboards = Array.isArray(rive?.contents?.artboards)
    ? rive.contents.artboards.map((artboard) => ({
        name: artboard.name,
        animations: Array.isArray(artboard.animations) ? artboard.animations : [],
        stateMachines: Array.isArray(artboard.stateMachines)
          ? artboard.stateMachines.map((machine) => machine.name)
          : [],
      }))
    : [];
  const activeArtboard = rive?.activeArtboard || artboards[0]?.name || "";
  const activeArtboardData =
    artboards.find((artboard) => artboard.name === activeArtboard) || artboards[0];

  return {
    artboards,
    activeArtboard,
    stateMachines: activeArtboardData?.stateMachines || rive?.stateMachineNames || [],
    animations: activeArtboardData?.animations || rive?.animationNames || [],
    viewModels,
  };
}

function BookRiveMetadataProbe({ page, onMetadata }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || page?.contentType !== "rive" || !page?.riveUrl) {
      onMetadata(null);
      return undefined;
    }

    let riveInstance = null;
    let cancelled = false;
    const riveSrc = `${import.meta.env.BASE_URL}${page.riveUrl.replace(/^\//, "")}${
      page.riveVersion ? `?v=${encodeURIComponent(page.riveVersion)}` : ""
    }`;

    riveInstance = new Rive({
      src: riveSrc,
      canvas,
      autoplay: false,
      autoBind: true,
      artboard: page.riveArtboard || undefined,
      stateMachines: page.riveStateMachine || undefined,
      shouldDisableRiveListeners: false,
      onLoad: () => {
        if (!cancelled) onMetadata(getBookRiveMetadata(riveInstance));
      },
      onLoadError: () => {
        if (!cancelled) onMetadata({ error: "Could not read this Rive file" });
      },
    });

    return () => {
      cancelled = true;
      riveInstance?.cleanup();
    };
  }, [onMetadata, page?.contentType, page?.riveArtboard, page?.riveStateMachine, page?.riveUrl, page?.riveVersion]);

  return <canvas ref={canvasRef} className="book-rive-metadata-canvas" aria-hidden="true" />;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return window.btoa(binary);
}

function BookNumberField({ label, value, min, max, step = 1, onChange }) {
  const [draftValue, setDraftValue] = useState(String(value));
  const skipBlurCommitRef = useRef(false);

  useEffect(() => {
    setDraftValue(String(value));
  }, [value]);

  const commitValue = (nextValue) => {
    const numericValue = readNumber(nextValue, value);
    const clampedValue = clampValue(numericValue, min ?? -Infinity, max ?? Infinity);
    setDraftValue(formatScrubNumber(clampedValue, step));
    onChange(clampedValue);
  };

  const startScrub = (event) => {
    if (event.button !== 0) return;

    const input = event.currentTarget;
    const startValue = readNumber(draftValue, value);
    const startX = event.clientX;
    const startY = event.clientY;
    let scrubbing = false;

    const onPointerMove = (moveEvent) => {
      const dx = moveEvent.clientX - startX;
      const dy = startY - moveEvent.clientY;
      const distance = dx + dy;

      if (!scrubbing && Math.abs(distance) < 3) return;
      scrubbing = true;
      moveEvent.preventDefault();
      document.documentElement.classList.add("book-dev-scrubbing");

      const multiplier = moveEvent.shiftKey ? 5 : moveEvent.altKey ? 0.1 : 1;
      const delta = distance * step * 0.25 * multiplier;
      const nextValue = clampValue(startValue + delta, min ?? -Infinity, max ?? Infinity);
      const formatted = formatScrubNumber(nextValue, step);
      setDraftValue(formatted);
      onChange(nextValue);
    };

    const onPointerUp = (upEvent) => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.documentElement.classList.remove("book-dev-scrubbing");
      if (scrubbing) {
        upEvent.preventDefault();
        input.blur();
      }
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  return (
    <div className="book-dev-row">
      <label>{label}</label>
      <input
        className="book-dev-scrub-input"
        type="text"
        min={min}
        max={max}
        step={step}
        inputMode="decimal"
        value={draftValue}
        onPointerDown={startScrub}
        onChange={(event) => setDraftValue(event.target.value)}
        onBlur={() => {
          if (skipBlurCommitRef.current) {
            skipBlurCommitRef.current = false;
            return;
          }
          commitValue(draftValue);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            commitValue(draftValue);
            event.currentTarget.blur();
          }
          if (event.key === "Escape") {
            skipBlurCommitRef.current = true;
            setDraftValue(String(value));
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

function BookTextField({ label, value, onChange }) {
  return (
    <div className="book-dev-row">
      <label>{label}</label>
      <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  );
}

function BookColorField({ label, value, onChange }) {
  const color = /^#[0-9a-f]{6}$/i.test(value) ? value : "#ffffff";
  return (
    <div className="book-dev-row book-dev-color-row">
      <label>{label}</label>
      <span className="book-dev-color-control">
        <input type="color" value={color} onChange={(event) => onChange(event.target.value)} />
        <input type="text" value={value} onChange={(event) => onChange(event.target.value)} />
      </span>
    </div>
  );
}

function SliceModeField({ label, value, onChange }) {
  return (
    <div className="slice-dev-mode-row">
      <span>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)}>
        <option value="fixed">Fixed</option>
        <option value="stretch">Stretch</option>
        <option value="repeat">Repeat</option>
      </select>
    </div>
  );
}

function SliceDevPanel({ config, setConfig, guidesVisible, setGuidesVisible, editBreakpointId, setEditBreakpointId }) {
  const [hidden, setHidden] = useState(true);
  const [message, setMessage] = useState("");
  const [panelPosition, setPanelPosition] = useState(() => {
    try {
      const saved = window.localStorage.getItem("slice-dev-panel-position");
      return saved ? clampPanelPosition(JSON.parse(saved)) : { x: 16, y: 16 };
    } catch {
      return { x: 16, y: 16 };
    }
  });
  const normalized = normalizeSliceConfig(config);
  const activeSliceConfig = getSliceVariantForWidth(config, Number.POSITIVE_INFINITY, editBreakpointId);
  const activeBreakpoint = normalized.breakpoints.find((breakpoint) => breakpoint.id === editBreakpointId);

  useEffect(() => {
    setGuidesVisible(normalized.showGuides);
  }, [normalized.showGuides, setGuidesVisible]);

  useEffect(() => {
    if (editBreakpointId !== "base" && !normalized.breakpoints.some((breakpoint) => breakpoint.id === editBreakpointId)) {
      setEditBreakpointId("base");
    }
  }, [editBreakpointId, normalized.breakpoints, setEditBreakpointId]);

  useEffect(() => {
    window.localStorage.setItem("slice-dev-panel-position", JSON.stringify(panelPosition));
  }, [panelPosition]);

  const updateConfig = (patch) => {
    setConfig((currentConfig) => normalizeSliceConfig({ ...currentConfig, ...patch }));
  };
  const updateActiveSlice = (patch) => {
    setConfig((currentConfig) => updateSliceVariant(currentConfig, editBreakpointId, patch));
  };
  const updateBreakpoint = (patch) => {
    if (!activeBreakpoint) return;
    updateConfig({
      breakpoints: normalized.breakpoints.map((breakpoint) =>
        breakpoint.id === activeBreakpoint.id ? { ...breakpoint, ...patch } : breakpoint,
      ),
    });
  };
  const addBreakpoint = () => {
    const existingWidths = normalized.breakpoints.map((breakpoint) => breakpoint.maxWidth);
    const fallbackWidth = existingWidths.includes(700) ? 360 : 700;
    const nextBreakpoint = normalizeSliceBreakpoint(
      {
        id: `slice-bp-${Date.now()}`,
        label: `<= ${fallbackWidth}px`,
        maxWidth: fallbackWidth,
        xGuides: activeSliceConfig.xGuides,
        yGuides: activeSliceConfig.yGuides,
        columnModes: activeSliceConfig.columnModes,
        rowModes: activeSliceConfig.rowModes,
      },
      normalized.breakpoints.length,
      normalized.sourceWidth,
      normalized.sourceHeight,
      activeSliceConfig.xGuides,
      activeSliceConfig.yGuides,
      activeSliceConfig.columnModes,
      activeSliceConfig.rowModes,
    );

    updateConfig({ breakpoints: [...normalized.breakpoints, nextBreakpoint] });
    setEditBreakpointId(nextBreakpoint.id);
  };
  const removeActiveBreakpoint = () => {
    if (!activeBreakpoint) return;
    updateConfig({ breakpoints: normalized.breakpoints.filter((breakpoint) => breakpoint.id !== activeBreakpoint.id) });
    setEditBreakpointId("base");
  };
  const addGuide = (axis) => {
    if (axis === "x") {
      const nextGuide = Math.round(activeSliceConfig.sourceWidth / 2);
      updateActiveSlice({ xGuides: [...activeSliceConfig.xGuides, nextGuide] });
    } else {
      const nextGuide = Math.round(activeSliceConfig.sourceHeight / 2);
      updateActiveSlice({ yGuides: [...activeSliceConfig.yGuides, nextGuide] });
    }
  };
  const removeGuide = (axis, index) => {
    if (axis === "x") {
      updateActiveSlice({ xGuides: activeSliceConfig.xGuides.filter((_, guideIndex) => guideIndex !== index) });
    } else {
      updateActiveSlice({ yGuides: activeSliceConfig.yGuides.filter((_, guideIndex) => guideIndex !== index) });
    }
  };
  const updateMode = (axis, index, mode) => {
    if (axis === "x") {
      updateActiveSlice({
        columnModes: activeSliceConfig.columnModes.map((currentMode, modeIndex) => (modeIndex === index ? mode : currentMode)),
      });
    } else {
      updateActiveSlice({
        rowModes: activeSliceConfig.rowModes.map((currentMode, modeIndex) => (modeIndex === index ? mode : currentMode)),
      });
    }
  };
  const startPanelDrag = (event) => {
    if (event.button !== 0) return;
    if (event.target.closest("button, input, select, textarea")) return;

    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startPosition = panelPosition;

    const onPointerMove = (moveEvent) => {
      moveEvent.preventDefault();
      setPanelPosition(
        clampPanelPosition({
          x: startPosition.x + moveEvent.clientX - startX,
          y: startPosition.y + moveEvent.clientY - startY,
        }),
      );
    };
    const onPointerUp = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
      document.documentElement.classList.remove("slice-panel-dragging");
    };

    document.documentElement.classList.add("slice-panel-dragging");
    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  const applyConfig = async () => {
    setMessage("Saving...");
    try {
      const response = await fetch("/__slice-dev/apply-config", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ config: normalizeSliceConfig(config) }),
      });
      const result = await response.json();
      if (!result.ok) throw new Error(result.error || "Save failed");
      setMessage("Saved to code.");
    } catch (error) {
      setMessage(error.message);
    }
  };

  if (hidden) {
    return (
      <button
        className="slice-dev-tab"
        type="button"
        onClick={() => {
          updateConfig({ showGuides: true });
          setGuidesVisible(true);
          setHidden(false);
        }}
      >
        Slicer
      </button>
    );
  }

  return (
    <aside
      className="slice-dev-panel"
      style={{ left: `${panelPosition.x}px`, top: `${panelPosition.y}px` }}
      aria-label="Border slicer tool"
      data-lenis-prevent
    >
      <div className="slice-dev-header" onPointerDown={startPanelDrag}>
        <strong>Border Slicer</strong>
        <button type="button" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>
      <p className="slice-dev-help">
        Drag the red guides on the image. Use Left + right or Top + bottom when you want the whole decoration to resize.
      </p>
      <BookTextField label="Source" value={normalized.source} onChange={(source) => updateConfig({ source })} />
      <BookNumberField
        label="Source W"
        value={normalized.sourceWidth}
        min={1}
        step={1}
        onChange={(sourceWidth) => updateConfig({ sourceWidth })}
      />
      <BookNumberField
        label="Source H"
        value={normalized.sourceHeight}
        min={1}
        step={1}
        onChange={(sourceHeight) => updateConfig({ sourceHeight })}
      />
      <BookNumberField
        label="Output width"
        value={normalized.width}
        min={1}
        step={1}
        onChange={(width) => updateConfig({ width })}
      />
      <BookNumberField
        label="Output height"
        value={normalized.height}
        min={1}
        step={1}
        onChange={(height) => updateConfig({ height })}
      />
      <div className="slice-dev-section">
        <span>Constraints</span>
        <div className="slice-dev-row">
          <label>Horizontal</label>
          <select
            value={normalized.horizontalConstraint}
            onChange={(event) => updateConfig({ horizontalConstraint: event.target.value })}
          >
            <option value="left">Left fixed</option>
            <option value="right">Right fixed</option>
            <option value="center">Center fixed</option>
            <option value="stretch">Left + right resize</option>
          </select>
        </div>
        <div className="slice-dev-row">
          <label>Vertical</label>
          <select
            value={normalized.verticalConstraint}
            onChange={(event) => updateConfig({ verticalConstraint: event.target.value })}
          >
            <option value="top">Top fixed</option>
            <option value="bottom">Bottom fixed</option>
            <option value="center">Center fixed</option>
            <option value="stretch">Top + bottom resize</option>
          </select>
        </div>
      </div>
      <BookNumberField label="Move down" value={normalized.top} step={1} onChange={(top) => updateConfig({ top })} />
      <BookNumberField label="Move from left" value={normalized.left} step={1} onChange={(left) => updateConfig({ left })} />
      <BookNumberField label="Move from right" value={normalized.right} step={1} onChange={(right) => updateConfig({ right })} />
      <BookNumberField label="Move from bottom" value={normalized.bottom} step={1} onChange={(bottom) => updateConfig({ bottom })} />
      <div className="slice-dev-section">
        <div className="slice-dev-section-header">
          <span>Breakpoint guides</span>
          <button type="button" onClick={addBreakpoint}>
            Add
          </button>
        </div>
        <div className="slice-dev-row">
          <label>Edit</label>
          <select value={editBreakpointId} onChange={(event) => setEditBreakpointId(event.target.value)}>
            <option value="base">Base / desktop</option>
            {normalized.breakpoints.map((breakpoint) => (
              <option key={breakpoint.id} value={breakpoint.id}>
                {breakpoint.label}
              </option>
            ))}
          </select>
        </div>
        {activeBreakpoint ? (
          <>
            <BookNumberField
              label="Max screen"
              value={activeBreakpoint.maxWidth}
              min={1}
              step={1}
              onChange={(maxWidth) => updateBreakpoint({ maxWidth, label: `<= ${Math.round(maxWidth)}px` })}
            />
            <button type="button" onClick={removeActiveBreakpoint}>
              Delete selected breakpoint
            </button>
          </>
        ) : (
          <p className="slice-dev-help">Base is used above all breakpoint sizes. Add a breakpoint for phone/tablet guide values.</p>
        )}
      </div>
      <div className="slice-dev-section">
        <div className="slice-dev-section-header">
          <span>Vertical guides</span>
          <button type="button" onClick={() => addGuide("x")}>
            Add
          </button>
        </div>
        {activeSliceConfig.xGuides.map((guide, index) => (
          <div className="slice-dev-guide-row" key={`x-${index}`}>
            <BookNumberField
              label={`X ${index + 1}`}
              value={guide}
              min={1}
              max={activeSliceConfig.sourceWidth - 1}
              step={1}
              onChange={(nextGuide) =>
                updateActiveSlice({
                  xGuides: activeSliceConfig.xGuides.map((currentGuide, guideIndex) =>
                    guideIndex === index ? nextGuide : currentGuide,
                  ),
                })
              }
            />
            <button type="button" onClick={() => removeGuide("x", index)}>
              Delete
            </button>
          </div>
        ))}
      </div>
      <div className="slice-dev-section">
        <div className="slice-dev-section-header">
          <span>Horizontal guides</span>
          <button type="button" onClick={() => addGuide("y")}>
            Add
          </button>
        </div>
        {activeSliceConfig.yGuides.map((guide, index) => (
          <div className="slice-dev-guide-row" key={`y-${index}`}>
            <BookNumberField
              label={`Y ${index + 1}`}
              value={guide}
              min={1}
              max={activeSliceConfig.sourceHeight - 1}
              step={1}
              onChange={(nextGuide) =>
                updateActiveSlice({
                  yGuides: activeSliceConfig.yGuides.map((currentGuide, guideIndex) =>
                    guideIndex === index ? nextGuide : currentGuide,
                  ),
                })
              }
            />
            <button type="button" onClick={() => removeGuide("y", index)}>
              Delete
            </button>
          </div>
        ))}
      </div>
      <div className="slice-dev-section">
        <span>Column behavior</span>
        {activeSliceConfig.columnModes.map((mode, index) => (
          <SliceModeField
            key={`column-${index}`}
            label={`Column ${index + 1}`}
            value={mode}
            onChange={(nextMode) => updateMode("x", index, nextMode)}
          />
        ))}
      </div>
      <div className="slice-dev-section">
        <span>Row behavior</span>
        {activeSliceConfig.rowModes.map((mode, index) => (
          <SliceModeField
            key={`row-${index}`}
            label={`Row ${index + 1}`}
            value={mode}
            onChange={(nextMode) => updateMode("y", index, nextMode)}
          />
        ))}
      </div>
      <label className="slice-dev-check">
        <span>Show guides</span>
        <input
          type="checkbox"
          checked={guidesVisible}
          onChange={(event) => {
            setGuidesVisible(event.target.checked);
            updateConfig({ showGuides: event.target.checked });
          }}
        />
      </label>
      <div className="slice-dev-actions">
        <button type="button" onClick={() => setConfig(normalizeSliceConfig(BORDER_SLICE_CONFIG))}>
          Reset
        </button>
        <button type="button" onClick={applyConfig}>
          Apply to code
        </button>
      </div>
      {message ? <p className="slice-dev-message">{message}</p> : null}
    </aside>
  );
}

function BookDevPanel({ config, setConfig }) {
  const [hidden, setHidden] = useState(true);
  const [message, setMessage] = useState("");
  const [riveFiles, setRiveFiles] = useState([]);
  const [riveMetadata, setRiveMetadata] = useState(null);
  const [riveHints, setRiveHints] = useState(null);
  const [panelPosition, setPanelPosition] = useState(() => {
    try {
      const saved = window.localStorage.getItem("book-dev-panel-position");
      return saved ? clampPanelPosition(JSON.parse(saved)) : defaultBookPanelPosition();
    } catch {
      return defaultBookPanelPosition();
    }
  });
  const normalized = normalizeBookConfig(config);
  const [selectedPageId, setSelectedPageId] = useState(normalized.pages[0]?.id || "");
  const selectedPage =
    normalized.pages.find((page) => page.id === selectedPageId) ?? normalized.pages[0];

  useEffect(() => {
    if (!normalized.pages.some((page) => page.id === selectedPageId)) {
      setSelectedPageId(normalized.pages[0]?.id || "");
    }
  }, [normalized.pages, selectedPageId]);

  const loadRiveFiles = async () => {
    try {
      const response = await fetch("/__book-dev/list-rive-files");
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not list Rive files");
      setRiveFiles(Array.isArray(result.files) ? result.files : []);
    } catch (error) {
      setMessage(error.message);
    }
  };

  useEffect(() => {
    loadRiveFiles();
  }, []);

  useEffect(() => {
    const onResize = () => {
      setPanelPosition((current) => clampPanelPosition(current));
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    window.localStorage.setItem("book-dev-panel-position", JSON.stringify(panelPosition));
  }, [panelPosition]);

  useEffect(() => {
    let cancelled = false;
    const loadRiveHints = async () => {
      if (!selectedPage?.riveUrl) {
        setRiveHints(null);
        return;
      }

      try {
        const response = await fetch(`/__book-dev/rive-hints?file=${encodeURIComponent(selectedPage.riveUrl)}`);
        const result = await response.json();
        if (!cancelled) {
          setRiveHints(response.ok && result.ok ? result : null);
        }
      } catch {
        if (!cancelled) setRiveHints(null);
      }
    };

    loadRiveHints();
    return () => {
      cancelled = true;
    };
  }, [selectedPage?.riveUrl, selectedPage?.riveVersion]);

  const updateConfig = (patch) => {
    setConfig((current) => normalizeBookConfig({ ...current, ...patch }));
  };

  const updateSelectedPage = (patch) => {
    if (!selectedPage) return;
    updateConfig({
      pages: normalized.pages.map((page) =>
        page.id === selectedPage.id ? { ...page, ...patch } : page,
      ),
    });
  };

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      !riveMetadata?.stateMachines?.length
    ) {
      return;
    }

    if (
      selectedPage.riveStateMachine &&
      riveMetadata.stateMachines.includes(selectedPage.riveStateMachine)
    ) {
      return;
    }

    updateSelectedPage({
      riveStateMachine: riveMetadata.stateMachines[0],
      riveVersion: String(Date.now()),
    });
  }, [
    riveMetadata?.stateMachines,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveStateMachine,
  ]);

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      riveMetadata?.artboards?.length ||
      !riveHints?.likelyArtboards?.length
    ) {
      return;
    }

    if (
      selectedPage.riveArtboard &&
      riveHints.likelyArtboards.includes(selectedPage.riveArtboard)
    ) {
      return;
    }

    updateSelectedPage({
      riveArtboard: riveHints.likelyArtboards[0],
      riveVersion: String(Date.now()),
    });
  }, [
    riveHints?.likelyArtboards,
    riveMetadata?.artboards,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveArtboard,
  ]);

  useEffect(() => {
    if (
      !selectedPage ||
      selectedPage.contentType !== "rive" ||
      riveMetadata?.stateMachines?.length ||
      !riveHints?.interactionNames?.length
    ) {
      return;
    }

    const likelyStateMachine = riveHints.interactionNames.find((name) =>
      /^(interaction|main|idle)$/i.test(name),
    );

    if (!likelyStateMachine) return;
    if (selectedPage.riveStateMachine === likelyStateMachine) return;

    updateSelectedPage({
      riveStateMachine: likelyStateMachine,
      riveVersion: String(Date.now()),
    });
  }, [
    riveHints?.interactionNames,
    riveMetadata?.stateMachines,
    selectedPage?.contentType,
    selectedPage?.id,
    selectedPage?.riveStateMachine,
  ]);

  const addPage = () => {
    const nextPage = normalizeBookPage(
      {
        id: `page-${Date.now()}`,
        label: `Page ${normalized.pages.length + 1}`,
        contentType: "image",
        imageUrl: "",
        backgroundPosition: "center center",
        backgroundColor: "#ffffff",
      },
      normalized.pages.length,
    );
    updateConfig({ pages: [...normalized.pages, nextPage] });
    setSelectedPageId(nextPage.id);
  };

  const removeSelectedPage = () => {
    if (!selectedPage || normalized.pages.length <= 2) return;
    const nextPages = normalized.pages.filter((page) => page.id !== selectedPage.id);
    updateConfig({ pages: nextPages });
    setSelectedPageId(nextPages[0]?.id || "");
  };

  const moveSelectedPage = (direction) => {
    if (!selectedPage) return;
    const currentIndex = normalized.pages.findIndex((page) => page.id === selectedPage.id);
    const nextIndex = clampValue(currentIndex + direction, 0, normalized.pages.length - 1);
    if (currentIndex === nextIndex) return;
    const nextPages = [...normalized.pages];
    const [page] = nextPages.splice(currentIndex, 1);
    nextPages.splice(nextIndex, 0, page);
    updateConfig({ pages: nextPages });
  };

  const uploadRiveFile = async (file) => {
    if (!selectedPage || !file) return;
    if (!file.name.toLowerCase().endsWith(".riv")) {
      setMessage("Choose a .riv file");
      return;
    }

    try {
      const base64 = arrayBufferToBase64(await file.arrayBuffer());
      const response = await fetch("/__book-dev/upload-rive", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ name: file.name, base64 }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) throw new Error(result.error || "Could not upload Rive file");

      updateSelectedPage({
        contentType: "rive",
        riveUrl: result.riveUrl,
        riveArtboard: "",
        riveStateMachine: "",
        riveVersion: String(Date.now()),
      });
      await loadRiveFiles();
      setMessage(`Added ${file.name}`);
    } catch (error) {
      setMessage(error.message);
    }
  };

  const applyToCode = async () => {
    try {
      const response = await fetch("/__book-dev/apply-config", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({ config: normalized }),
      });
      const result = await response.json();
      if (!response.ok || !result.ok) {
        throw new Error(result.error || "Could not update book settings");
      }
      setMessage(`Saved ${result.count} book pages`);
    } catch (error) {
      setMessage(`${error.message}. Is Vite dev server running?`);
    }
  };

  const startPanelDrag = (event) => {
    if (event.button !== 0 || event.target.closest("button, input, select, textarea")) return;

    const startX = event.clientX;
    const startY = event.clientY;
    const startPosition = panelPosition;

    const onPointerMove = (moveEvent) => {
      moveEvent.preventDefault();
      setPanelPosition(
        clampPanelPosition({
          x: startPosition.x + moveEvent.clientX - startX,
          y: startPosition.y + moveEvent.clientY - startY,
        }),
      );
    };

    const onPointerUp = () => {
      document.removeEventListener("pointermove", onPointerMove, true);
      document.removeEventListener("pointerup", onPointerUp, true);
    };

    document.addEventListener("pointermove", onPointerMove, true);
    document.addEventListener("pointerup", onPointerUp, true);
  };

  if (hidden) {
    return (
      <button className="book-dev-tab" type="button" onClick={() => setHidden(false)}>
        Book
      </button>
    );
  }

  return (
    <aside
      className="book-dev-panel"
      aria-label="Flip book editor"
      style={{ left: `${panelPosition.x}px`, top: `${panelPosition.y}px` }}
      data-lenis-prevent
    >
      <div className="book-dev-header" onPointerDown={startPanelDrag}>
        <div>
          <strong>Book</strong>
          <span>Flip book editor</span>
        </div>
        <button type="button" onClick={() => setHidden(true)}>
          Hide
        </button>
      </div>

      <div className="book-dev-actions">
        <button type="button" onClick={addPage}>Add page</button>
        <button type="button" onClick={removeSelectedPage}>Remove</button>
        <button type="button" onClick={() => moveSelectedPage(-1)}>Move up</button>
        <button type="button" onClick={() => moveSelectedPage(1)}>Move down</button>
        <button type="button" onClick={applyToCode}>Apply to code</button>
      </div>

      <div className="book-dev-group">
        <span>Page</span>
        <div className="book-dev-row">
          <label>Selected</label>
          <select value={selectedPage?.id || ""} onChange={(event) => setSelectedPageId(event.target.value)}>
            {normalized.pages.map((page, index) => (
              <option key={page.id} value={page.id}>
                {index + 1}. {page.label}
              </option>
            ))}
          </select>
        </div>
        {selectedPage ? (
          <>
            <BookTextField label="Label" value={selectedPage.label} onChange={(label) => updateSelectedPage({ label })} />
            <div className="book-dev-row">
              <label>Content</label>
              <select
                value={selectedPage.contentType}
                onChange={(event) => updateSelectedPage({ contentType: event.target.value })}
              >
                {BOOK_CONTENT_TYPES.map((type) => (
                  <option key={type} value={type}>{type}</option>
                ))}
              </select>
            </div>
            <BookTextField label="Image URL" value={selectedPage.imageUrl} onChange={(imageUrl) => updateSelectedPage({ imageUrl })} />
            <BookTextField label="Position" value={selectedPage.backgroundPosition} onChange={(backgroundPosition) => updateSelectedPage({ backgroundPosition })} />
            <BookColorField label="Background" value={selectedPage.backgroundColor} onChange={(backgroundColor) => updateSelectedPage({ backgroundColor })} />
            <div className="book-dev-row">
              <label>Rive file</label>
              <select
                value={selectedPage.riveUrl}
                onChange={(event) =>
                  updateSelectedPage({
                    contentType: "rive",
                    riveUrl: event.target.value,
                    riveArtboard: "",
                    riveStateMachine: "",
                    riveVersion: String(Date.now()),
                  })
                }
              >
                <option value="">Choose file</option>
                {riveFiles.map((file) => (
                  <option key={file} value={file}>{file}</option>
                ))}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Upload Rive</label>
              <input
                type="file"
                accept=".riv"
                onChange={(event) => {
                  uploadRiveFile(event.target.files?.[0]);
                  event.target.value = "";
                }}
              />
            </div>
            <div className="book-dev-row">
              <label>Reload file</label>
              <button
                type="button"
                onClick={() => updateSelectedPage({ riveVersion: String(Date.now()) })}
              >
                Reload selected
              </button>
            </div>
            <label className="book-dev-check">
              <span>Rive interactive</span>
              <input
                type="checkbox"
                checked={selectedPage.riveInteractive}
                onChange={(event) => updateSelectedPage({ riveInteractive: event.target.checked })}
              />
            </label>
            <div className="book-dev-row">
              <label>Artboard</label>
              <select
                value={selectedPage.riveArtboard}
                onChange={(event) => updateSelectedPage({ riveArtboard: event.target.value, riveStateMachine: "" })}
              >
                <option value="">
                  {riveMetadata?.activeArtboard ? `Default (${riveMetadata.activeArtboard})` : "Default"}
                </option>
                {riveMetadata?.artboards?.map((artboard) => (
                  <option key={artboard.name} value={artboard.name}>{artboard.name}</option>
                ))}
                {!riveMetadata?.artboards?.length
                  ? riveHints?.likelyArtboards?.map((artboard) => (
                      <option key={artboard} value={artboard}>{artboard}</option>
                    ))
                  : null}
              </select>
            </div>
            <div className="book-dev-row">
              <label>State machine</label>
              <select
                value={selectedPage.riveStateMachine}
                onChange={(event) => updateSelectedPage({ riveStateMachine: event.target.value })}
              >
                <option value="">Auto first state machine</option>
                {riveMetadata?.stateMachines?.map((machine) => (
                  <option key={machine} value={machine}>{machine}</option>
                ))}
                {!riveMetadata?.stateMachines?.length
                  ? riveHints?.interactionNames
                      ?.filter((name) => /^(interaction|main|idle)$/i.test(name))
                      .map((machine) => (
                        <option key={machine} value={machine}>{machine}</option>
                      ))
                  : null}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Rive fit</label>
              <select
                value={selectedPage.riveFit}
                onChange={(event) => updateSelectedPage({ riveFit: event.target.value })}
              >
                {BOOK_RIVE_FIT_OPTIONS.map((fit) => (
                  <option key={fit} value={fit}>{fit}</option>
                ))}
              </select>
            </div>
            <div className="book-dev-row">
              <label>Rive align</label>
              <select
                value={selectedPage.riveAlignment}
                onChange={(event) => updateSelectedPage({ riveAlignment: event.target.value })}
              >
                {BOOK_RIVE_ALIGNMENT_OPTIONS.map((alignment) => (
                  <option key={alignment} value={alignment}>{alignment}</option>
                ))}
              </select>
            </div>
            <BookNumberField label="Rive width" value={selectedPage.riveWidth} min={10} max={400} step={1} onChange={(riveWidth) => updateSelectedPage({ riveWidth })} />
            <BookNumberField label="Rive height" value={selectedPage.riveHeight} min={10} max={400} step={1} onChange={(riveHeight) => updateSelectedPage({ riveHeight })} />
            <BookNumberField label="Rive X" value={selectedPage.riveX} min={-200} max={200} step={1} onChange={(riveX) => updateSelectedPage({ riveX })} />
            <BookNumberField label="Rive Y" value={selectedPage.riveY} min={-200} max={200} step={1} onChange={(riveY) => updateSelectedPage({ riveY })} />
            {riveMetadata?.viewModels?.length ? (
              <div className="book-dev-rive-meta">
                <span>View models</span>
                {riveMetadata.viewModels.map((model) => (
                  <div key={model.name || "default"} className="book-dev-rive-model">
                    <strong>{model.name || "Unnamed"}</strong>
                    <small>
                      {model.instanceCount} instance{model.instanceCount === 1 ? "" : "s"}
                      {model.instanceNames?.length ? `: ${model.instanceNames.join(", ")}` : ""}
                    </small>
                    {model.properties?.length ? <code>{model.properties.join(", ")}</code> : null}
                  </div>
                ))}
              </div>
            ) : riveHints?.viewModels?.length ? (
              <div className="book-dev-rive-meta">
                <span>View model hints</span>
                {riveHints.viewModels.map((name) => (
                  <div key={name} className="book-dev-rive-model">
                    <strong>{name}</strong>
                    {riveHints.interactionNames?.length ? (
                      <code>{riveHints.interactionNames.join(", ")}</code>
                    ) : null}
                  </div>
                ))}
              </div>
            ) : selectedPage.contentType === "rive" ? (
              <p className="book-dev-message">No view models found in this Rive file.</p>
            ) : null}
            <BookTextField label="Alt" value={selectedPage.alt} onChange={(alt) => updateSelectedPage({ alt })} />
            {selectedPage.contentType === "rive" ? (
              <BookRiveMetadataProbe page={selectedPage} onMetadata={setRiveMetadata} />
            ) : null}
          </>
        ) : null}
      </div>

      <div className="book-dev-group">
        <span>Book</span>
        <BookNumberField label="Page width" value={normalized.pageWidth} min={140} max={900} onChange={(pageWidth) => updateConfig({ pageWidth })} />
        <BookNumberField label="Page ratio" value={normalized.pageRatio} min={0.45} max={1.4} step={0.01} onChange={(pageRatio) => updateConfig({ pageRatio })} />
        <BookNumberField label="Scale" value={normalized.bookScale} min={0.25} max={2.5} step={0.01} onChange={(bookScale) => updateConfig({ bookScale })} />
        <BookNumberField label="Perspective" value={normalized.perspective} min={300} max={4000} step={10} onChange={(perspective) => updateConfig({ perspective })} />
        <BookNumberField label="Tilt" value={normalized.tiltX} min={-30} max={30} onChange={(tiltX) => updateConfig({ tiltX })} />
        <BookNumberField label="Speed" value={normalized.flipDuration} min={100} max={3000} step={50} onChange={(flipDuration) => updateConfig({ flipDuration })} />
        <BookNumberField label="Click delay" value={normalized.turnUnlockDelay} min={0} max={3000} step={50} onChange={(turnUnlockDelay) => updateConfig({ turnUnlockDelay })} />
        <BookNumberField label="Hover" value={normalized.hoverLiftAngle} min={0} max={35} onChange={(hoverLiftAngle) => updateConfig({ hoverLiftAngle })} />
        <div className="book-dev-row">
          <label>Easing</label>
          <select value={normalized.easing} onChange={(event) => updateConfig({ easing: event.target.value })}>
            {BOOK_EASING_OPTIONS.map((easing) => (
              <option key={easing} value={easing}>{easing}</option>
            ))}
          </select>
        </div>
        <label className="book-dev-check">
          <span>Lock turns</span>
          <input
            type="checkbox"
            checked={normalized.lockedDuringTurn}
            onChange={(event) => updateConfig({ lockedDuringTurn: event.target.checked })}
          />
        </label>
      </div>

      {message ? <p className="book-dev-message">{message}</p> : null}
    </aside>
  );
}

function App() {
  const [vineConfigs, setVineConfigs] = useState(() =>
    (VINE_CONFIGS.length ? VINE_CONFIGS : [DEFAULT_VINE_CONFIG]).map(normalizeVineConfig),
  );
  const [bookConfig, setBookConfig] = useState(() => normalizeBookConfig(BOOK_CONFIG));
  const [vineColors, setVineColors] = useState(() => normalizeVineColors(VINE_GLOBAL_COLORS));
  const [sliceConfig, setSliceConfig] = useState(() => normalizeSliceConfig(BORDER_SLICE_CONFIG));
  const [sliceGuidesVisible, setSliceGuidesVisible] = useState(false);
  const [sliceEditBreakpointId, setSliceEditBreakpointId] = useState("base");

  return (
    <main className="page">
      <LenisSmoothScroll />
      <section className="section-1" aria-label="Portfolio hero">
        <WebGLProceduralVines configs={vineConfigs} colors={vineColors} />
        <LogoTicker />
        <img
          className="corner-illustration corner-illustration-left"
          src="/frame-left.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="corner-illustration corner-illustration-right"
          src="/frame-right.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-crystal-left"
          src="/crystal-3.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-stone"
          src="/stone.svg"
          alt=""
          aria-hidden="true"
        />
        <img
          className="ground-illustration ground-illustration-crystal-right"
          src="/crystal-4.svg"
          alt=""
          aria-hidden="true"
        />
        <div className="center-content">
          <div className="copy-card">
            <div className="rive-layer" aria-hidden="true">
              <RiveCanvas />
            </div>

            <div className="copy-outline">
              <div className="copy-stack">
                <h1>Creating vector animations for your websites</h1>
                <p>
                  Hi it’s Dani, I am the best interactive designer/animator,
                  graphic/motion designer, UX/UI designer, creating stunning
                  interactions for your Web-sites and apps.{" "}
                </p>
              </div>
            </div>

            <nav className="actions" aria-label="Social links">
              <a className="button contact" href="mailto:hello@example.com">
                Contact me
              </a>
              <a className="button square" href="#" aria-label="Instagram">
                <InstagramIcon />
              </a>
              <a className="button square" href="#" aria-label="X">
                <XIcon />
              </a>
              <a className="button square" href="#" aria-label="LinkedIn">
                <LinkedinIcon />
              </a>
            </nav>
          </div>
        </div>
      </section>
      <section className="section-2" aria-label="Portfolio section two">
        <img
          className="section-2-decoration section-2-rooftop"
          src="/chinese-rooftop.svg"
          alt=""
          aria-hidden="true"
        />
        <div className="section-2-border-layer" aria-hidden={sliceGuidesVisible ? "false" : "true"}>
          <div className="section-2-border-slot section-2-border-slot-left">
            <SlicedBorderDecoration
              config={sliceConfig}
              setConfig={setSliceConfig}
              guidesVisible={false}
              editBreakpointId={sliceEditBreakpointId}
            />
          </div>
          <div
            className={`section-2-border-wrap section-2-border-slot section-2-border-slot-right${
              sliceGuidesVisible ? " is-editing" : ""
            }`}
          >
            <SlicedBorderDecoration
              config={sliceConfig}
              setConfig={setSliceConfig}
              guidesVisible={sliceGuidesVisible}
              editBreakpointId={sliceEditBreakpointId}
            />
          </div>
        </div>
        <img
          className="section-coral-illustration section-coral-illustration-top-right"
          src="/stone-crystal-left.svg"
          alt=""
          aria-hidden="true"
        />
        <FlipBook config={bookConfig} />
      </section>
      <section className="scroll-section scroll-section-mint" aria-label="Portfolio section three" />
      <RiveDevPanel />
      <VineDevPanel
        configs={vineConfigs}
        setConfigs={setVineConfigs}
        colors={vineColors}
        setColors={setVineColors}
      />
      <BookDevPanel config={bookConfig} setConfig={setBookConfig} />
      <SliceDevPanel
        config={sliceConfig}
        setConfig={setSliceConfig}
        guidesVisible={sliceGuidesVisible}
        setGuidesVisible={setSliceGuidesVisible}
        editBreakpointId={sliceEditBreakpointId}
        setEditBreakpointId={setSliceEditBreakpointId}
      />
    </main>
  );
}

const rootElement = document.getElementById("root");
const root = window.__portfolioRoot ?? createRoot(rootElement);
window.__portfolioRoot = root;
root.render(<App />);
