(function (root, factory) {
  "use strict";
  const core = factory();
  if (typeof module === "object" && module.exports) module.exports = core;
  else root.PasteBenchCore = core;
})(typeof window === "object" ? window : globalThis, function () {
  "use strict";

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const pad = (value) => String(value).padStart(2, "0");
  const round = (value) => Number(value.toFixed(4));

  function formatJson(input, pretty = true) {
    const source = input.trim();
    JSON.parse(source);

    // Keep the spelling and precision of numbers and strings from the original JSON.
    const tokens = source.match(/"(?:[^"\\]|\\[\s\S])*"|[^\s"{}\[\]:,]+|[{}\[\]:,]/g);
    if (!pretty) return tokens.join("");

    let depth = 0;
    const parts = [];
    const line = () => parts.push("\n", "  ".repeat(depth));
    for (const [index, token] of tokens.entries()) {
      const previous = tokens[index - 1];
      const next = tokens[index + 1];
      if (token === "{" || token === "[") {
        parts.push(token);
        depth++;
        if (next !== "}" && next !== "]") line();
      } else if (token === "}" || token === "]") {
        depth--;
        if (previous !== "{" && previous !== "[") line();
        parts.push(token);
      } else if (token === ",") {
        parts.push(",");
        line();
      } else {
        parts.push(token === ":" ? ": " : token);
      }
    }
    return parts.join("");
  }

  function jsonStats(value) {
    const stats = { keys: 0, objects: 0, arrays: 0, values: 0, depth: 0 };
    const pending = [[value, 0]];
    while (pending.length) {
      const [item, depth] = pending.pop();
      stats.values++;
      stats.depth = Math.max(depth, stats.depth);
      if (Array.isArray(item)) {
        stats.arrays++;
        for (const child of item) pending.push([child, depth + 1]);
      } else if (isObject(item)) {
        const keys = Object.keys(item);
        stats.objects++;
        stats.keys += keys.length;
        for (const key of keys) pending.push([item[key], depth + 1]);
      }
    }
    return stats;
  }

  function toTypeScript(value, rootName = "Root") {
    const used = new Set();
    const interfaces = [];
    const identifier = /^[A-Za-z_$][\w$]*$/;
    const nameFor = (hint) => {
      const words = String(hint).match(/[A-Za-z0-9_$]+/g) || ["Item"];
      let stem = words.map((word) => word[0].toUpperCase() + word.slice(1)).join("");
      if (!identifier.test(stem)) stem = "Item" + stem;
      let name = stem;
      for (let i = 2; used.has(name); i++) name = stem + i;
      used.add(name);
      return name;
    };

    function objectType(objects, name) {
      const declaration = { name, properties: [] };
      interfaces.push(declaration);
      const fields = new Map();
      for (const object of objects) {
        for (const [key, item] of Object.entries(object)) {
          if (!fields.has(key)) fields.set(key, []);
          fields.get(key).push(item);
        }
      }
      for (const [key, items] of fields) {
        const field = identifier.test(key) ? key : JSON.stringify(key);
        const optional = items.length < objects.length ? "?" : "";
        declaration.properties.push(`  ${field}${optional}: ${describeType(items, key)};`);
      }
      return name;
    }

    function describeType(items, hint, arrayElement = false, root = false) {
      const variants = new Set();
      const objects = items.filter(isObject);
      const arrays = items.filter(Array.isArray);
      for (const item of items) {
        if (item === null) variants.add("null");
        else if (typeof item !== "object") variants.add(typeof item);
      }
      if (objects.length) variants.add(objectType(objects, nameFor(hint)));
      if (arrays.length) {
        const elements = arrays.flat();
        variants.add(describeType(elements, root ? hint + "Item" : hint, true) + "[]");
      }
      const type = Array.from(variants).join(" | ") || "unknown";
      return arrayElement && variants.size > 1 ? `(${type})` : type;
    }

    const name = nameFor(rootName);
    const rootType = isObject(value)
      ? objectType([value], name)
      : describeType([value], name, false, true);
    const definitions = interfaces.map(({ name: typeName, properties }) => {
      const prefix = typeName === name ? "export interface " : "interface ";
      const body = properties.length ? `{\n${properties.join("\n")}\n}` : "{}";
      return prefix + typeName + " " + body;
    });
    if (!isObject(value)) definitions.unshift(`export type ${name} = ${rootType};`);
    return definitions.join("\n\n");
  }

  const monthNames = [
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December"
  ];
  const weekdayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const cronFields = [
    [0, 59], [0, 23], [1, 31], [1, 12, monthNames], [0, 7, weekdayNames]
  ];

  function parseCronField(source, [min, max, names]) {
    const values = new Set();
    const groups = [];
    const number = (token) => {
      if (/^\d+$/.test(token)) return Number(token);
      const index = names?.findIndex((name) => name.slice(0, 3).toUpperCase() === token) ?? -1;
      return index < 0 ? NaN : min + index;
    };

    for (const part of source.split(",")) {
      const match = /^(\*|(?:\d+|[A-Z]{3})(?:-(?:\d+|[A-Z]{3}))?)(?:\/(\d+))?$/.exec(part);
      if (!match) throw new Error("Invalid cron field: " + source);
      const [, range, stepText] = match;
      const bounds = range.split("-");
      const start = range === "*" ? min : number(bounds[0]);
      const end = range === "*" ? max : bounds.length === 2 ? number(bounds[1]) : start;
      const step = stepText === undefined ? 1 : Number(stepText);
      if (!(start >= min && start <= end && end <= max) ||
          !Number.isSafeInteger(step) || step < 1 ||
          (stepText !== undefined && range !== "*" && bounds.length === 1)) {
        throw new Error("Out-of-range cron field: " + source);
      }

      groups.push({ start, end, step, wildcard: range === "*" });
      for (let value = start; value <= end; value += step) {
        values.add(names === weekdayNames && value === 7 ? 0 : value);
      }
    }

    return {
      values: Array.from(values).sort((a, b) => a - b),
      unrestricted: source === "*",
      startsWithWildcard: source.startsWith("*"),
      groups
    };
  }

  function parseCron(expression) {
    if (/[\r\n]/.test(expression.trim())) throw new Error("Use one cron expression at a time.");
    const tokens = expression.trim().toUpperCase().split(/\s+/);
    if (tokens.length !== 5) throw new Error("Cron needs five fields.");
    const [minute, hour, day, month, weekday] = tokens.map((token, index) =>
      parseCronField(token, cronFields[index])
    );
    return { minute, hour, day, month, weekday };
  }

  function describeCron(expression) {
    const { minute, hour, day, month, weekday } = parseCron(expression);
    const list = new Intl.ListFormat("en", { type: "disjunction" });
    const fieldText = (field, show = String) => list.format(field.groups.map((group) => {
      const { start, end, step, wildcard } = group;
      if (wildcard && step === 1) return "all values";
      if (wildcard) return `every ${step} starting at ${show(start)}`;
      if (start === end) return show(start);
      const range = `${show(start)} through ${show(end)}`;
      return step === 1 ? range : `every ${step} from ${range}`;
    }));
    let time;
    if (hour.values.length === 1 && minute.values.length === 1) {
      time = `At ${pad(hour.values[0])}:${pad(minute.values[0])}`;
    } else if (minute.unrestricted) {
      time = "Every minute";
    } else if (minute.groups.length === 1 && minute.groups[0].wildcard) {
      const { step } = minute.groups[0];
      time = `Every ${step} minutes${60 % step ? " within each hour" : ""}`;
    } else {
      time = `At minute ${fieldText(minute)}`;
    }
    if (!hour.unrestricted && !(hour.values.length === 1 && minute.values.length === 1)) {
      time += ` during hour ${fieldText(hour, pad)}`;
    }

    const days = [];
    if (!day.unrestricted) days.push(`days ${fieldText(day)} of the month`);
    if (!weekday.unrestricted) days.push(fieldText(weekday, (value) => weekdayNames[value % 7]));
    const either = !day.startsWithWildcard && !weekday.startsWithWildcard;
    const calendar = days.length ? " on " + days.join(either ? " or " : " and ") : " every day";
    const months = month.unrestricted ? "" : ` in ${fieldText(month, (value) => monthNames[value - 1])}`;
    return `${time}${calendar}${months} (UTC)`;
  }

  function nextRuns(expression, fromDate, n = 5) {
    const { minute, hour, day, month, weekday } = parseCron(expression);
    const from = new Date(fromDate).getTime();
    if (!Number.isFinite(from)) throw new Error("A valid start date is required.");
    if (!Number.isSafeInteger(n) || n < 0) throw new Error("Run count must be a nonnegative integer.");

    const results = [];
    const dayMs = 86400000;
    const date = new Date(Math.floor(from / dayMs) * dayMs);
    const either = !day.startsWithWildcard && !weekday.startsWithWildcard;
    let daysWithoutRun = 0;
    // The UTC Gregorian calendar (including weekdays) repeats every 400 years.
    while (results.length < n && daysWithoutRun <= 146097 && Number.isFinite(date.getTime())) {
      const matchDay = day.values.includes(date.getUTCDate());
      const matchWeekday = weekday.values.includes(date.getUTCDay());
      const matchCalendar = either ? matchDay || matchWeekday : matchDay && matchWeekday;
      daysWithoutRun++;
      if (matchCalendar && month.values.includes(date.getUTCMonth() + 1)) {
        for (const h of hour.values) {
          for (const m of minute.values) {
            const time = date.getTime() + (h * 60 + m) * 60000;
            if (time <= from || time > 8640000000000000) continue;
            results.push(new Date(time));
            if (results.length === n) return results;
            daysWithoutRun = 0;
          }
        }
      }
      date.setUTCDate(date.getUTCDate() + 1);
    }
    return results;
  }

  function encodeBase64(text) {
    const bytes = new TextEncoder().encode(text);
    const parts = [];
    for (let i = 0; i < bytes.length; i += 8192) {
      parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
    }
    return btoa(parts.join(""));
  }

  function base64Bytes(input) {
    const source = input.replace(/[\t\r\n ]/g, "").replace(/-/g, "+").replace(/_/g, "/");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(source) || source.length % 4 === 1 ||
        (source.includes("=") && source.length % 4 !== 0)) {
      throw new Error("Invalid Base64 data.");
    }
    const binary = atob(source);
    if (btoa(binary).replace(/=+$/, "") !== source.replace(/=+$/, "")) {
      throw new Error("Invalid Base64 padding bits.");
    }
    return Uint8Array.from(binary, (character) => character.charCodeAt(0));
  }

  function decodeBase64(input) {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(base64Bytes(input));
  }

  function decodeJwt(input) {
    const [headerPart, payloadPart, signature, extra] = input.trim().split(".");
    if (extra !== undefined || !headerPart || !payloadPart || signature === undefined ||
        ![headerPart, payloadPart, signature].every((part) => /^[A-Za-z0-9_-]*$/.test(part))) {
      throw new Error("Expected a three-part JWT.");
    }
    const header = JSON.parse(decodeBase64(headerPart));
    const payload = JSON.parse(decodeBase64(payloadPart));
    if (!isObject(header) || typeof header.alg !== "string" || !header.alg || !isObject(payload)) {
      throw new Error("JWT header and payload must be objects, with an algorithm in the header.");
    }
    if ((header.alg === "none") !== (signature === "")) {
      throw new Error("Unexpected JWT signature segment.");
    }
    if (signature) base64Bytes(signature);
    return { header, payload, signatureVerified: false };
  }

  function jwtExpiry(payload, now) {
    if (!Object.hasOwn(payload, "exp")) return { status: "missing" };
    if (typeof payload.exp !== "number") return { status: "invalid" };
    const expiresAt = new Date(payload.exp * 1000);
    if (!Number.isFinite(expiresAt.getTime())) {
      return { status: "invalid" };
    }
    const delta = payload.exp * 1000 - Number(now);
    return { status: delta <= 0 ? "expired" : "unexpired", expiresAt, delta };
  }

  function parseTimestamp(input) {
    const source = input.trim();
    if (!/^-?(?:\d{10}|\d{13})$/.test(source)) throw new Error("Expected a 10- or 13-digit Unix timestamp.");
    const unit = source.replace(/^-/, "").length === 10 ? "seconds" : "milliseconds";
    const date = new Date(Number(source) * (unit === "seconds" ? 1000 : 1));
    return { date, unit, iso: date.toISOString(), utc: date.toUTCString() };
  }

  function relativeTime(differenceMs) {
    const seconds = differenceMs / 1000;
    const units = [[31536000, "year"], [86400, "day"], [3600, "hour"], [60, "minute"], [1, "second"]];
    const [size, unit] = units.find(([length]) => Math.abs(seconds) >= length) || units.at(-1);
    const amount = Math.trunc(seconds / size) || 0;
    return new Intl.RelativeTimeFormat("en", { numeric: "auto" }).format(amount, unit);
  }

  const decimal = "[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:e[+-]?\\d+)?";
  const channelPattern = new RegExp(`^(${decimal})(%)?$`, "i");
  const anglePattern = new RegExp(`^(${decimal})(deg|grad|rad|turn)?$`, "i");

  function readChannel(source, max, percentageOnly = false) {
    const match = channelPattern.exec(source);
    if (!match || (percentageOnly && !match[2])) throw new Error("Invalid color channel.");
    const number = Number(match[1]);
    const limit = match[2] ? 100 : max;
    if (!(number >= 0 && number <= limit)) throw new Error("Color channel out of range.");
    return number / limit * max;
  }

  function hslToRgb(h, s, l) {
    const amplitude = s * Math.min(l, 1 - l);
    return [0, 8, 4].map((offset) => {
      const k = (offset + h / 30) % 12;
      return (l - amplitude * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255;
    });
  }

  function parseColor(input) {
    const source = input.trim();
    const hex = /^#([\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.exec(source);
    let channels;
    let alpha = 1;
    if (hex) {
      const digits = hex[1].length <= 4 ? hex[1].replace(/./g, "$&$&") : hex[1];
      channels = digits.match(/../g).map((pair) => parseInt(pair, 16));
      if (channels.length === 4) alpha = channels.pop() / 255;
    } else {
      const match = /^(rgb|rgba|hsl|hsla)\(([\s\S]+)\)$/i.exec(source);
      if (!match) throw new Error("Expected hex, RGB, or HSL.");
      const [, format, args] = match;
      const comma = args.includes(",");
      const [body, opacity, extra] = comma ? [args] : args.split("/");
      const parts = comma ? body.split(",").map((part) => part.trim()) : body.trim().split(/\s+/);
      const alphaPart = comma && parts.length === 4 ? parts.pop() : opacity?.trim();
      if (parts.length !== 3 || extra !== undefined) throw new Error("Expected three color channels.");
      if (alphaPart !== undefined) alpha = readChannel(alphaPart, 1);
      if (format.toLowerCase().startsWith("rgb")) {
        channels = parts.map((part) => readChannel(part, 255));
      } else {
        const angle = anglePattern.exec(parts[0]);
        const factor = { deg: 1, grad: 0.9, rad: 180 / Math.PI, turn: 360 };
        const degrees = angle ? Number(angle[1]) * factor[(angle[2] || "deg").toLowerCase()] : NaN;
        if (!Number.isFinite(degrees)) throw new Error("Invalid hue.");
        channels = hslToRgb((degrees % 360 + 360) % 360, readChannel(parts[1], 1, true),
          readChannel(parts[2], 1, true));
      }
    }
    const [r, g, b] = channels;
    return { r, g, b, a: alpha };
  }

  function colorFormats(color) {
    const { r, g, b, a = 1 } = color;
    const [red, green, blue] = [r, g, b].map((channel) => channel / 255);
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    const delta = max - min;
    const lightness = (min + max) / 2;
    const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * lightness - 1));
    let hue = 0;
    if (delta) {
      if (max === red) hue = (green - blue) / delta;
      else if (max === green) hue = (blue - red) / delta + 2;
      else hue = (red - green) / delta + 4;
    }
    const opacity = a < 1 ? ` / ${round(a)}` : "";
    const hexChannels = a < 1 ? [r, g, b, a * 255] : [r, g, b];
    return {
      hex: "#" + hexChannels.map((channel) => Math.round(channel).toString(16).padStart(2, "0")).join("").toUpperCase(),
      rgb: `rgb(${round(r)} ${round(g)} ${round(b)}${opacity})`,
      hsl: `hsl(${round((hue * 60 + 360) % 360)} ${round(saturation * 100)}% ${round(lightness * 100)}%${opacity})`
    };
  }

  function contrastRatio(foreground, background) {
    const front = typeof foreground === "string" ? parseColor(foreground) : foreground;
    const back = typeof background === "string" ? parseColor(background) : background;
    const alpha = front.a ?? 1;
    const channels = ["r", "g", "b"];
    const luminance = (values) => values.map((value) => {
      const srgb = value / 255;
      return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
    }).reduce((total, value, i) => total + value * [0.2126, 0.7152, 0.0722][i], 0);
    const a = luminance(channels.map((key) => alpha * front[key] + (1 - alpha) * back[key]));
    const b = luminance(channels.map((key) => back[key]));
    return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
  }

  function colorShades(color) {
    return [-0.6, -0.4, -0.2, 0, 0.2, 0.4, 0.6].map((amount) => {
      const target = amount < 0 ? 0 : 255;
      const mix = (channel) => channel + (target - channel) * Math.abs(amount);
      const { r, g, b, a } = color;
      return colorFormats({ r: mix(r), g: mix(g), b: mix(b), a }).hex;
    });
  }

  function parseUrl(input) {
    const source = input.trim();
    if (!/^[a-z][a-z\d+.-]*:/i.test(source) || /[\s\u0000-\u001f\u007f]/.test(source)) {
      throw new Error("Expected an absolute URL.");
    }
    const url = new URL(source);
    if (!url.hostname && !["mailto:", "tel:", "file:", "urn:"].includes(url.protocol)) {
      throw new Error("A URL host or supported scheme is required.");
    }
    return {
      href: url.href, protocol: url.protocol, host: url.host, hostname: url.hostname,
      port: url.port, pathname: url.pathname, hash: url.hash, params: Array.from(url.searchParams)
    };
  }

  function rebuildUrl(input, params) {
    const original = parseUrl(input);
    if (original.params.length === params.length && original.params.every(([key, value], i) =>
      key === params[i][0] && value === params[i][1])) return original.href;
    const url = new URL(original.href);
    url.search = new URLSearchParams(params).toString();
    return url.href;
  }

  function readDelimited(input, delimiter) {
    const rows = [];
    let row = [];
    let value = "";
    let state = "start";
    let recordStarted = false;
    const finishField = () => {
      row.push(value);
      value = "";
      state = "start";
    };
    const finishRecord = () => {
      if (recordStarted) {
        finishField();
        rows.push(row);
      }
      row = [];
      recordStarted = false;
    };

    for (let i = 0; i < input.length; i++) {
      const char = input[i];
      if (state === "quoted") {
        if (char !== '"') value += char;
        else if (input[i + 1] === '"') {
          value += '"';
          i++;
        } else state = "closed";
      } else if (char === "\r" || char === "\n") {
        if (char === "\r" && input[i + 1] === "\n") i++;
        finishRecord();
      } else if (char === delimiter) {
        recordStarted = true;
        finishField();
      } else if (char === '"' && state === "start") {
        recordStarted = true;
        state = "quoted";
      } else if (state === "closed" || char === '"') {
        throw new Error("Unexpected character outside a quoted field.");
      } else {
        recordStarted = true;
        state = "unquoted";
        value += char;
      }
    }
    if (state === "quoted") throw new Error("Unclosed quoted field.");
    finishRecord();
    return rows;
  }

  function parseCsv(input, delimiter) {
    const text = input.replace(/^\uFEFF/, "");
    const candidates = delimiter === undefined ? [",", "\t"] : [delimiter];
    const tables = [];
    for (const separator of candidates) {
      if (typeof separator !== "string" || separator.length !== 1 || /["\r\n]/.test(separator)) {
        throw new Error("Expected a one-character delimiter.");
      }
      // Skip impossible candidates without a second pass through the record parser.
      if (delimiter === undefined && !text.includes(separator)) continue;
      try {
        const rows = readDelimited(text, separator);
        if (!rows.length) continue;
        const width = rows[0].length;
        if ((delimiter !== undefined || width > 1) && rows.every((row) => row.length === width)) {
          tables.push({ delimiter: separator, rows });
        }
      } catch (error) {
        if (delimiter !== undefined) throw error;
      }
    }
    const table = tables.sort((a, b) => b.rows[0].length - a.rows[0].length)[0];
    if (!table) throw new Error("Expected a consistent comma- or tab-delimited table.");
    const [rawHeaders, ...rows] = table.rows;
    const used = new Set();
    const reserved = new Set(rawHeaders.map((header) => header.trim()).filter(Boolean));
    const headers = rawHeaders.map((header, i) => {
      const original = header.trim();
      const base = original || `column_${i + 1}`;
      let name = base;
      for (let suffix = 2; used.has(name) || (reserved.has(name) && name !== original); suffix++) {
        name = `${base}_${suffix}`;
      }
      used.add(name);
      return name;
    });
    return { delimiter: table.delimiter, headers, rows };
  }

  function cellType(input) {
    if (input === "") return "empty";
    const value = input.trim();
    if (/^(true|false)$/i.test(value)) return "boolean";
    const number = Number(value);
    const underflows = number === 0 && /[1-9]/.test(value.split(/e/i, 1)[0]);
    if (/^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) &&
        Number.isFinite(number) && !underflows && (!Number.isInteger(number) || Number.isSafeInteger(number))) {
      return "number";
    }
    return "string";
  }

  function csvColumns(table) {
    return table.headers.map((name, index) => {
      const types = new Set();
      let count = 0;
      let min = Infinity;
      let max = -Infinity;
      let mean = 0;
      for (const row of table.rows) {
        const value = row[index];
        const type = cellType(value);
        if (type === "empty") continue;
        types.add(type);
        if (type === "number") {
          const number = Number(value);
          count++;
          min = Math.min(min, number);
          max = Math.max(max, number);
          mean = mean * ((count - 1) / count) + number / count;
        }
      }
      const type = types.size > 1 ? "string" : Array.from(types)[0] || "empty";
      return { name, type, numeric: type === "number" ? { count, min, max, mean } : null };
    });
  }

  function csvToJson(table, columns = csvColumns(table)) {
    return table.rows.map((row) => Object.fromEntries(row.map((value, i) => {
      const { name, type } = columns[i];
      let converted = value;
      if (value === "") converted = null;
      else if (type === "number") converted = Number(value);
      else if (type === "boolean") converted = value.trim().toLowerCase() === "true";
      return [name, converted];
    })));
  }

  function parseEnv(input) {
    const lines = input.replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
    const entries = [];
    const keys = new Set();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trimStart();
      if (!line || line.startsWith("#")) continue;
      const match = /^(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*([\s\S]*)$/.exec(line);
      if (!match) throw new Error("Invalid environment assignment on line " + (i + 1) + ".");
      const [, key, raw] = match;
      const lineNumber = i + 1;
      const quote = raw[0];
      let value;
      if (quote === '"' || quote === "'" || quote === "`") {
        let source = raw.slice(1);
        let end;
        for (;;) {
          end = -1;
          for (let j = 0; j < source.length; j++) {
            if (source[j] === "\\" && quote === '"') j++;
            else if (source[j] === quote) {
              end = j;
              break;
            }
          }
          if (end !== -1 || ++i >= lines.length) break;
          source += "\n" + lines[i];
        }
        if (end < 0 || !/^\s*(?:#.*)?$/.test(source.slice(end + 1))) {
          throw new Error("Invalid quoted value on line " + lineNumber + ".");
        }
        value = source.slice(0, end);
        if (quote === '"') {
          const escapes = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\" };
          value = value.replace(/\\([nrt"\\])/g, (_, char) => escapes[char]);
        }
      } else {
        // dotenv: # starts a comment only when preceded by whitespace.
        value = raw.replace(/\s#.*$/, "").trimEnd();
      }
      entries.push({ key, value, line: lineNumber, duplicate: keys.has(key), empty: value === "" });
      keys.add(key);
    }
    return entries;
  }

  function textStats(input) {
    return {
      words: input.trim() ? input.trim().split(/\s+/u).length : 0,
      characters: Array.from(input).length,
      lines: input ? input.split(/\r\n|\n|\r/).length : 0
    };
  }

  function slugify(input) {
    return input.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
  }

  function textTransforms(input) {
    return {
      uppercase: input.toUpperCase(),
      lowercase: input.toLowerCase(),
      slug: slugify(input),
      base64: encodeBase64(input)
    };
  }

  function attempt(transform, input) {
    try {
      return transform(input);
    } catch {
      return null;
    }
  }

  const detection = (type, confidence, label) => ({ type, confidence, label });
  const detectors = {
    json(input) {
      if (!/^[{["\d-]|^(?:true|false|null)$/.test(input) || /^-?(?:\d{10}|\d{13})$/.test(input)) return null;
      // A parsed JSON null is valid data.
      return attempt((value) => {
        JSON.parse(value);
        return detection("json", 1, "JSON");
      }, input);
    },
    jwt: (input) => input.split(".").length === 3 && attempt(decodeJwt, input)
      ? detection("jwt", 0.99, "JWT") : null,
    cron: (input) => /^\S+(?:[^\S\r\n]+\S+){4}$/.test(input) &&
      // Five bare numbers are ambiguous (scores, IDs): require cron syntax evidence.
      /[*\/,\-]|[A-Za-z]/.test(input) && attempt(parseCron, input)
      ? detection("cron", 0.99, "Cron") : null,
    timestamp: (input) => {
      if (!/^(?:\d{10}|\d{13})$/.test(input)) return null;
      const value = Number(input);
      const seconds = input.length === 13 ? value / 1000 : value;
      // Plausible window 2000-2100; long phone/order IDs fall outside it.
      return seconds >= 946684800 && seconds <= 4102444800 && attempt(parseTimestamp, input)
        ? detection("timestamp", 0.94, "Unix timestamp") : null;
    },
    color: (input) => /^(?:#|rgba?\(|hsla?\()/i.test(input) && attempt(parseColor, input)
      ? detection("color", 0.99, "Color") : null,
    url: (input) => /^[a-z][a-z\d+.-]*:/i.test(input) && attempt(parseUrl, input)
      ? detection("url", 0.99, "URL") : null,
    env: (input) => {
      if (!input.includes("=")) return null;
      // A single whitespace-free token that is valid Base64 is Base64, not .env
      // (except KEY=, an empty-value assignment).
      if (!/\s/.test(input) && !/^[A-Z][A-Z0-9_]*=$/.test(input) &&
          attempt(base64Bytes, input)) return null;
      // A bare query string (a=1&b=2) is not an env file.
      if (!/[\r\n]/.test(input) && /&[\w.-]+=/.test(input)) return null;
      const entries = attempt(parseEnv, input);
      if (!entries?.length) return null;
      if (entries.length === 1) {
        // Single line needs env shape: UPPER_SNAKE key or tight key=value,
        // so prose/math like "x = 5" or "E = mc^2" stays plain text.
        const line = input.trim();
        if (!/^(?:export\s+)?[A-Z][A-Z0-9_]{1,}\s*=/.test(line) &&
            !/^[A-Za-z_][\w.-]*=\S/.test(line)) return null;
      }
      return detection("env", entries.length > 1 ? 0.98 : 0.8, ".env");
    },
    csv: (input) => {
      if (!/[\r\n]/.test(input) || !/[,\t]/.test(input)) return null;
      const table = attempt(parseCsv, input);
      if (!table?.rows.length) return null;
      // Two lines of prose with commas parse as a 2x2 table. Accept 2+ data
      // rows, any TSV (tabs are strong evidence), or one data row under an
      // identifier-like header with a numeric/boolean cell.
      const headerLike = table.headers.every((h) => /^[A-Za-z_][\w -]*$/.test(h.trim()));
      const typedCell = table.rows[0].some((cell) =>
        /^-?\d+(?:\.\d+)?$/.test(String(cell).trim()) ||
        /^(?:true|false)$/i.test(String(cell).trim()));
      return table.rows.length >= 2 || table.delimiter === "\t" || (headerLike && typedCell)
        ? detection("csv", 0.93, table.delimiter === "\t" ? "TSV" : "CSV") : null;
    },
    base64: (input) => {
      if (!/^[A-Za-z0-9+/_=\-\t\r\n]+$/.test(input)) return null;
      const explicit = /[=+/]/.test(input);
      if (input.length < 4) return null;
      const decoded = attempt(decodeBase64, input);
      if (decoded && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(decoded)) {
        const confidence = explicit ? 0.97 : input.length >= 8 ? 0.86 : 0.72;
        return detection("base64", confidence, "Base64");
      }
      return explicit && attempt(base64Bytes, input) ? detection("base64", 0.82, "Base64") : null;
    },
    text: () => detection("text", 0.6, "Plain text")
  };

  function detect(input) {
    // Keep delimiting tabs on TSV records. Individual parsers handle their own whitespace.
    const source = input.trim();
    for (const [type, detector] of Object.entries(detectors)) {
      const result = detector(type === "csv" ? input : source);
      if (result) return result;
    }
  }

  return {
    detect, detectors, formatJson, jsonStats, toTypeScript,
    parseCron, describeCron, nextRuns, encodeBase64, decodeBase64, decodeJwt, jwtExpiry,
    parseTimestamp, relativeTime, parseColor, colorFormats, contrastRatio, colorShades,
    parseUrl, rebuildUrl, parseCsv, csvColumns, csvToJson, parseEnv, textStats, slugify, textTransforms
  };
});
