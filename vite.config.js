import fs from "node:fs/promises";
import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const valuesPath = path.resolve("src/rive-values.js");
const vineValuesPath = path.resolve("src/vine-values.js");
const bookValuesPath = path.resolve("src/book-values.js");
const sliceValuesPath = path.resolve("src/slice-values.js");
const bookRiveUploadDir = path.resolve("public/book-rive-uploads");
const publicPath = path.resolve("public");

function normalizeValue(property) {
  if (property.type === "color") {
    return {
      name: property.name,
      type: "color",
      value: {
        hex: property.hex,
        alpha: property.alpha,
      },
    };
  }

  return {
    name: property.name,
    type: property.type,
    value: property.value,
  };
}

function normalizeSliceConfig(config = {}) {
  const sourceWidth = Math.max(1, readNumber(config.sourceWidth, 470));
  const sourceHeight = Math.max(1, readNumber(config.sourceHeight, 812));
  const width = Math.max(1, readNumber(config.width, sourceWidth));
  const height = Math.max(1, readNumber(config.height, sourceHeight));
  const xGuides = normalizeSliceGuides(
    config.xGuides || [readNumber(config.sliceLeft, 145), sourceWidth - readNumber(config.sliceRight, 58)],
    sourceWidth,
  );
  const yGuides = normalizeSliceGuides(
    config.yGuides || [readNumber(config.sliceTop, 67), sourceHeight - readNumber(config.sliceBottom, 82)],
    sourceHeight,
  );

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

function readNumber(value, fallback) {
  const nextValue = Number.parseFloat(value);
  return Number.isNaN(nextValue) ? fallback : nextValue;
}

function clampValue(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function riveValueWriter() {
  return {
    name: "rive-value-writer",
    configureServer(server) {
      server.middlewares.use("/__rive-dev/apply-values", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        let body = "";
        request.on("data", (chunk) => {
          body += chunk;
        });
        request.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const values = Array.isArray(payload.properties)
              ? payload.properties
                  .filter((property) => property?.name && property.type !== "trigger" && property.type !== "list")
                  .map(normalizeValue)
              : [];
            const source = `export const RIVE_VIEW_MODEL_VALUES = ${JSON.stringify(values, null, 2)};\n`;

            await fs.writeFile(valuesPath, source, "utf8");

            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: true, count: values.length }));
          } catch (error) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
      });
    },
  };
}

const vineKeys = [
  "id",
  "label",
  "fromMode",
  "fromSelector",
  "fromX",
  "fromY",
  "fromAttach",
  "toMode",
  "toSelector",
  "toX",
  "toY",
  "toAttach",
  "points",
  "iterations",
  "stiffness",
  "sag",
  "gravity",
  "wind",
  "pointerStrength",
  "thickness",
  "leaves",
  "leafSize",
  "leafStart",
  "leafEnd",
  "leafJitter",
  "leafOffset",
  "leafAngle",
  "leafAttach",
  "flowers",
  "flowerSize",
  "flowerStart",
  "flowerEnd",
  "flowerJitter",
  "flowerOffset",
  "flowerAngle",
  "triggerSelector",
  "triggerThreshold",
  "seed",
  "color",
];

function normalizeVineConfig(config, index) {
  const normalized = {};
  vineKeys.forEach((key) => {
    if (config?.[key] !== undefined) normalized[key] = config[key];
  });

  normalized.id = String(normalized.id || `vine-${index + 1}`);
  normalized.label = String(normalized.label || `Vine ${index + 1}`);
  return normalized;
}

const defaultVineGlobalColors = {
  vineColor: "#496E2F",
  leafStrokeColor: "#496E2F",
};

function normalizeHexColor(value, fallback) {
  return /^#[0-9a-f]{6}$/i.test(value || "") ? value : fallback;
}

function normalizeVineGlobalColors(colors = {}) {
  return {
    vineColor: normalizeHexColor(colors.vineColor, defaultVineGlobalColors.vineColor),
    leafStrokeColor: normalizeHexColor(colors.leafStrokeColor, defaultVineGlobalColors.leafStrokeColor),
  };
}

function vineConfigWriter() {
  return {
    name: "vine-config-writer",
    configureServer(server) {
      server.middlewares.use("/__vine-dev/apply-configs", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        let body = "";
        request.on("data", (chunk) => {
          body += chunk;
        });
        request.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const colors = normalizeVineGlobalColors(payload.colors);
            const configs = Array.isArray(payload.configs)
              ? payload.configs.map(normalizeVineConfig)
              : [];
            const source = `export const VINE_GLOBAL_COLORS = ${JSON.stringify(colors, null, 2)};\n\nexport const VINE_CONFIGS = ${JSON.stringify(configs, null, 2)};\n`;

            await fs.writeFile(vineValuesPath, source, "utf8");

            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: true, count: configs.length }));
          } catch (error) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
      });
    },
  };
}

const bookKeys = [
  "pages",
  "pageWidth",
  "pageRatio",
  "bookScale",
  "perspective",
  "tiltX",
  "flipDuration",
  "turnUnlockDelay",
  "easing",
  "hoverLiftAngle",
  "lockedDuringTurn",
];

function normalizeBookPage(page, index) {
  const contentType = ["image", "rive"].includes(page?.contentType) ? page.contentType : "image";
  const riveFit = ["contain", "cover", "fill", "fitWidth", "fitHeight", "none"].includes(page?.riveFit)
    ? page.riveFit
    : "contain";
  const riveAlignment = ["center", "topCenter", "bottomCenter", "centerLeft", "centerRight"].includes(page?.riveAlignment)
    ? page.riveAlignment
    : "center";
  return {
    id: String(page?.id || `page-${index + 1}`),
    label: String(page?.label || `Page ${index + 1}`),
    contentType,
    imageUrl: String(page?.imageUrl || ""),
    backgroundPosition: String(page?.backgroundPosition || "center center"),
    backgroundColor: String(page?.backgroundColor || "#ffffff"),
    riveUrl: String(page?.riveUrl || ""),
    riveArtboard: String(page?.riveArtboard || ""),
    riveStateMachine: String(page?.riveStateMachine || ""),
    riveFit,
    riveAlignment,
    riveWidth: Number(page?.riveWidth) || 100,
    riveHeight: Number(page?.riveHeight) || 100,
    riveX: Number(page?.riveX) || 0,
    riveY: Number(page?.riveY) || 0,
    riveVersion: String(page?.riveVersion || ""),
    riveInteractive: page?.riveInteractive !== false,
    alt: String(page?.alt || page?.label || `Page ${index + 1}`),
  };
}

function normalizeBookConfig(config) {
  const normalized = {};
  bookKeys.forEach((key) => {
    if (config?.[key] !== undefined) normalized[key] = config[key];
  });
  normalized.pages = Array.isArray(normalized.pages)
    ? normalized.pages.map(normalizeBookPage)
    : [];
  normalized.pageWidth = Number(normalized.pageWidth) || 360;
  normalized.pageRatio = Number(normalized.pageRatio) || 0.75;
  normalized.bookScale = Number(normalized.bookScale) || 1;
  normalized.perspective = Number(normalized.perspective) || 1600;
  normalized.tiltX = Number(normalized.tiltX) || 12;
  normalized.flipDuration = Number(normalized.flipDuration) || 1100;
  normalized.turnUnlockDelay = Number(normalized.turnUnlockDelay) || 0;
  normalized.easing = String(normalized.easing || "cubic-bezier(0.22, 0.61, 0.36, 1)");
  normalized.hoverLiftAngle = Number(normalized.hoverLiftAngle) || 10;
  normalized.lockedDuringTurn = normalized.lockedDuringTurn !== false;
  return normalized;
}

function bookConfigWriter() {
  return {
    name: "book-config-writer",
    configureServer(server) {
      server.middlewares.use("/__book-dev/rive-hints", async (request, response) => {
        if (request.method !== "GET") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        try {
          const url = new URL(request.url || "", "http://localhost");
          const file = String(url.searchParams.get("file") || "");
          const normalizedFile = path.normalize(file).replace(/^(\.\.[/\\])+/, "");
          const absolute = path.resolve(publicPath, normalizedFile);

          if (!absolute.startsWith(publicPath) || !file.toLowerCase().endsWith(".riv")) {
            throw new Error("Invalid Rive file");
          }

          const buffer = await fs.readFile(absolute);
          const text = buffer.toString("latin1");
          const tokens = Array.from(new Set(text.split(/[^\x20-\x7e]+/)))
            .map((token) => token.trim())
            .filter((token) => token.length >= 3 && token.length <= 80);
          const viewModels = tokens.filter((token) => /^ViewModel/i.test(token));
          const likelyArtboards = tokens.filter(
            (token) =>
              /^[A-Z][a-z][A-Za-z0-9 _-]*$/.test(token) &&
              !/^ViewModel/i.test(token) &&
              !/hover|click|trigger|input|state|machine|property|number|boolean|bool|interaction|layer|rectangle|instance/i.test(token),
          ).sort((a, b) => {
            if (a === "Diamond") return -1;
            if (b === "Diamond") return 1;
            return a.localeCompare(b);
          });
          const interactionNames = tokens.filter((token) =>
            /hover|click|trigger|input/i.test(token) || /^(interaction|main|idle)$/i.test(token),
          );

          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({
            ok: true,
            tokens,
            viewModels,
            likelyArtboards,
            interactionNames,
          }));
        } catch (error) {
          response.statusCode = 500;
          response.setHeader("content-type", "application/json");
          response.end(JSON.stringify({ ok: false, error: error.message }));
        }
      });

      server.middlewares.use("/__book-dev/list-rive-files", async (request, response) => {
        if (request.method !== "GET") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        const files = [];
        const walk = async (dir) => {
          let entries = [];
          try {
            entries = await fs.readdir(dir, { withFileTypes: true });
          } catch {
            return;
          }

          await Promise.all(entries.map(async (entry) => {
            const absolute = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              await walk(absolute);
              return;
            }
            if (entry.isFile() && entry.name.toLowerCase().endsWith(".riv")) {
              files.push(path.relative(publicPath, absolute).split(path.sep).join("/"));
            }
          }));
        };

        await walk(publicPath);
        files.sort((a, b) => a.localeCompare(b));

        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify({ ok: true, files }));
      });

      server.middlewares.use("/__book-dev/upload-rive", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        let body = "";
        request.on("data", (chunk) => {
          body += chunk;
        });
        request.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const originalName = String(payload.name || "book-page.riv");
            const base64 = String(payload.base64 || "");
            const safeName = originalName
              .replace(/\.riv$/i, "")
              .replace(/[^a-z0-9-_]+/gi, "-")
              .replace(/^-+|-+$/g, "")
              .toLowerCase() || "book-page";
            const filename = `${Date.now()}-${safeName}.riv`;
            const buffer = Buffer.from(base64, "base64");

            if (!buffer.length) {
              throw new Error("Uploaded Rive file is empty");
            }

            await fs.mkdir(bookRiveUploadDir, { recursive: true });
            await fs.writeFile(path.join(bookRiveUploadDir, filename), buffer);

            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({
              ok: true,
              riveUrl: `book-rive-uploads/${filename}`,
              filename,
            }));
          } catch (error) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
      });

      server.middlewares.use("/__book-dev/apply-config", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        let body = "";
        request.on("data", (chunk) => {
          body += chunk;
        });
        request.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const config = normalizeBookConfig(payload.config);
            const source = `export const BOOK_CONFIG = ${JSON.stringify(config, null, 2)};\n`;

            await fs.writeFile(bookValuesPath, source, "utf8");

            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: true, count: config.pages.length }));
          } catch (error) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
      });
    },
  };
}

function sliceConfigWriter() {
  return {
    name: "slice-config-writer",
    configureServer(server) {
      server.middlewares.use("/__slice-dev/apply-config", (request, response) => {
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end("Method not allowed");
          return;
        }

        let body = "";
        request.on("data", (chunk) => {
          body += chunk;
        });
        request.on("end", async () => {
          try {
            const payload = JSON.parse(body || "{}");
            const config = normalizeSliceConfig(payload.config);
            const source = `export const BORDER_SLICE_CONFIG = ${JSON.stringify(config, null, 2)};\n`;

            await fs.writeFile(sliceValuesPath, source, "utf8");

            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: true }));
          } catch (error) {
            response.statusCode = 500;
            response.setHeader("content-type", "application/json");
            response.end(JSON.stringify({ ok: false, error: error.message }));
          }
        });
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), riveValueWriter(), vineConfigWriter(), bookConfigWriter(), sliceConfigWriter()],
});
