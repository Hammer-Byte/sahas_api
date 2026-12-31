// Pure rules for usage tracking: no database, socket or clock in here.
const { APP_TZ_OFFSET_MINUTES, formatAppDateTime } = require("../utils");
const { USAGE_MAX_RANGES, USAGE_MAX_CHAPTERS } = require("../constants");

const STATES = { WATCHING: "WATCHING", ACTIVE: "ACTIVE", IDLE: "IDLE", AWAY: "AWAY" };
// MEDIA: a video, audio or PDF. SELF_TEST: a self test, identified by its subject and chapters.
const ENTITY_TYPES = ["MEDIA", "SELF_TEST"];

const DAY_MS = 24 * 60 * 60 * 1000;
const OFFSET_MS = APP_TZ_OFFSET_MINUTES * 60 * 1000;

function emptyBucket() {
    return { active: 0, watch: 0, idle: 0 };
}

// Validate a message from the browser. Returns null when it cannot be trusted.
function parseActivityMessage(message) {
    if (!message || typeof message !== "object") return null;
    if (!Object.hasOwn(STATES, message.state)) return null;
    if (message.state === STATES.AWAY) return { state: STATES.AWAY, ranges: parseRanges(message.ranges), ...parseMediaNumbers(message) };

    const module = String(message.module || "");
    if (!/^[A-Z0-9_]{1,48}$/.test(module)) return null;

    let entity_type = null;
    let entity_id = null;
    if (ENTITY_TYPES.includes(message.entity_type)) {
        const id = Number(message.entity_id);
        if (Number.isInteger(id) && id > 0) {
            entity_type = message.entity_type;
            entity_id = id;
        }
    }

    return {
        state: message.state,
        module,
        entity_type,
        entity_id,
        path: String(message.path || "").slice(0, 128),
        ...(entity_type === "SELF_TEST" && { chapter_ids: parseIds(message.chapter_ids) }),
        ranges: parseRanges(message.ranges),
        ...parseMediaNumbers(message),
    };
}

function parseIds(ids) {
    if (!Array.isArray(ids)) return [];
    return ids
        .slice(0, USAGE_MAX_CHAPTERS)
        .map(Number)
        .filter((id) => Number.isInteger(id) && id > 0);
}

function parseMediaNumbers(message) {
    const total = Number(message.total);
    const position = Number(message.position);
    return {
        total: Number.isFinite(total) && total > 0 && total <= 200000 ? Math.round(total) : 0,
        position: Number.isFinite(position) && position >= 0 && position <= 200000 ? Math.round(position) : 0,
    };
}

function parseRanges(ranges) {
    if (!Array.isArray(ranges)) return [];
    return ranges
        .slice(0, USAGE_MAX_RANGES)
        .map((range) => (Array.isArray(range) ? [Number(range[0]), Number(range[1])] : null))
        .filter((range) => range && Number.isFinite(range[0]) && Number.isFinite(range[1]) && range[0] >= 0 && range[1] > range[0]);
}

// Union of [start, end] ranges, clipped to the length of the item.
function mergeRanges(ranges, total = 0) {
    const sorted = ranges
        .map(([start, end]) => [start, total ? Math.min(end, total) : end])
        .filter(([start, end]) => end > start)
        .sort((a, b) => a[0] - b[0]);

    const merged = [];
    for (const [start, end] of sorted) {
        const last = merged[merged.length - 1];
        // A gap under one second is player jitter, not a skipped part.
        if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
        else merged.push([start, end]);
    }
    return merged;
}

function coveredLength(ranges) {
    return Math.round(ranges.reduce((sum, [start, end]) => sum + (end - start), 0));
}

function coveredPercent(covered, total) {
    return total > 0 ? Math.min(100, Math.round((covered / total) * 100)) : 0;
}

// Split [from, to) into per-day pieces using the India calendar day.
function splitByAppDay(from, to) {
    const pieces = [];
    let start = from;
    while (start < to) {
        const nextMidnight = (Math.floor((start + OFFSET_MS) / DAY_MS) + 1) * DAY_MS - OFFSET_MS;
        const end = Math.min(to, nextMidnight);
        pieces.push({ date: formatAppDateTime(new Date(start)).slice(0, 10), ms: end - start });
        start = end;
    }
    return pieces;
}

// Add the time between two instants to a { "YYYY-MM-DD": {active, watch, idle} } map (milliseconds).
function accrue(days, state, from, to) {
    if (state === STATES.AWAY || !(to > from)) return days;
    for (const { date, ms } of splitByAppDay(from, to)) {
        const bucket = (days[date] ||= emptyBucket());
        if (state === STATES.IDLE) bucket.idle += ms;
        else bucket.active += ms;
        if (state === STATES.WATCHING) bucket.watch += ms;
    }
    return days;
}

// Take the whole seconds out of a day map, keeping the milliseconds for next time.
function takeSeconds(days) {
    const taken = [];
    for (const [date, bucket] of Object.entries(days)) {
        const row = { date };
        for (const key of ["active", "watch", "idle"]) {
            const seconds = Math.floor(bucket[key] / 1000);
            row[`${key}_sec`] = seconds;
            bucket[key] -= seconds * 1000;
        }
        if (row.active_sec || row.watch_sec || row.idle_sec) taken.push(row);
    }
    return taken;
}

module.exports = {
    STATES,
    parseActivityMessage,
    mergeRanges,
    coveredLength,
    coveredPercent,
    splitByAppDay,
    accrue,
    takeSeconds,
};
