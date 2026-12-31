/**
 * Keeps one running "segment" per user and turns state changes into saved time.
 *
 * Segment = one continuous stretch on one module or item. It becomes one USAGE_SESSIONS row.
 */
const { logger } = require("sahas_utils");
const { saveSegment, saveProgress } = require("../db/usage");
const { USAGE_MAX_IDLE_STRETCH_MS } = require("../constants");
const { STATES, accrue, takeSeconds } = require("./usage_rules");

// When a user has several tabs or devices open, the strongest state is the one counted.
const STATE_PRIORITY = { WATCHING: 3, ACTIVE: 2, IDLE: 1, AWAY: 0 };

const users = new Map(); // user_id -> { connections, segment, queue }
let order = 0; // increases with every message, to tell which connection changed last

function userEntry(userId) {
    let entry = users.get(userId);
    if (!entry) {
        entry = { connections: new Map(), segment: null, queue: Promise.resolve() };
        users.set(userId, entry);
    }
    return entry;
}

// Database writes of one user run one after another, never side by side.
function enqueue(entry, work) {
    entry.queue = entry.queue.then(work).catch((error) => logger.error(`usage tracker: ${error}`));
    return entry.queue;
}

// The connection whose time is counted: strongest state, then most recent change.
function countingConnection(entry) {
    let best = null;
    for (const connection of entry.connections.values()) {
        if (connection.state === STATES.AWAY) continue;
        if (
            !best ||
            STATE_PRIORITY[connection.state] > STATE_PRIORITY[best.state] ||
            (STATE_PRIORITY[connection.state] === STATE_PRIORITY[best.state] && connection.order > best.order)
        ) {
            best = connection;
        }
    }
    return best;
}

// The page address is part of the key, so each chapter or screen opened gets its own history row.
function segmentKey(context) {
    return `${context.module}|${context.entity_type || ""}|${context.entity_id || ""}|${context.path || ""}`;
}

// Count the running segment up to `until`.
function advance(segment, until) {
    if (until <= segment.countedUntil) return;
    let end = until;
    // A screen left on stops counting after 30 minutes of nothing.
    if (segment.state === STATES.IDLE) end = Math.min(end, segment.stateSince + USAGE_MAX_IDLE_STRETCH_MS);
    accrue(segment.days, segment.state, segment.countedUntil, end);
    if (end > segment.countedUntil) segment.lastCountedAt = end;
    segment.countedUntil = until;
}

function queueSave(userId, entry, segment) {
    const days = takeSeconds(segment.days);
    if (!days.length) return entry.queue;
    const snapshot = {
        user_id: userId,
        context: segment.context,
        device: segment.device,
        opened_from: segment.opened_from,
        started_at: segment.startedAt,
        ended_at: segment.lastCountedAt,
        days,
    };
    return enqueue(entry, async () => {
        segment.sessionId = await saveSegment({ ...snapshot, session_id: segment.sessionId });
    });
}

// Bring the user's segment in line with what their connections say now.
function reconcile(userId, entry, at) {
    const target = countingConnection(entry);
    const segment = entry.segment;

    if (segment) {
        advance(segment, at);
        if (!target || segmentKey(target.context) !== segment.key) {
            queueSave(userId, entry, segment);
            entry.segment = null;
        } else if (target.state !== segment.state) {
            segment.state = target.state;
            segment.stateSince = at;
        }
    }

    if (!entry.segment && target) {
        entry.segment = {
            key: segmentKey(target.context),
            context: target.context,
            device: target.device,
            opened_from: target.opened_from,
            state: target.state,
            stateSince: at,
            startedAt: at,
            countedUntil: at,
            lastCountedAt: at,
            days: {},
            sessionId: null,
        };
    }
}

function updateActivity(userId, connectionId, message, { device = null, opened_from = "BROWSER" } = {}) {
    const entry = userEntry(userId);
    const at = Date.now();
    const previous = entry.connections.get(connectionId);
    const context =
        message.state === STATES.AWAY
            ? previous?.context
            : {
                  module: message.module,
                  entity_type: message.entity_type,
                  entity_id: message.entity_id,
                  chapter_ids: message.chapter_ids,
                  path: message.path,
              };

    // Watched parts belong to the item that was open when they were played.
    const progressContext = previous?.context || context;

    if (context) {
        entry.connections.set(connectionId, {
            state: message.state,
            context,
            device,
            opened_from,
            order: ++order,
            lastSeen: at,
        });
    }
    reconcile(userId, entry, at);

    const media = message.ranges?.length ? (message.state === STATES.AWAY ? progressContext : context) : null;
    if (media?.entity_type === "MEDIA") {
        enqueue(entry, () =>
            saveProgress({
                user_id: userId,
                media_id: media.entity_id,
                ranges: message.ranges,
                total: message.total,
                position: message.position,
            }),
        );
    }
    return entry.queue;
}

// Any traffic from a connection, including the library's own keep-alive.
function touchConnection(userId, connectionId) {
    const connection = users.get(userId)?.connections.get(connectionId);
    if (connection) connection.lastSeen = Date.now();
}

/**
 * @param {boolean} silent true when the connection was lost without a goodbye:
 * time is then counted only up to the last moment it was heard.
 */
function disconnectConnection(userId, connectionId, { silent = false } = {}) {
    const entry = users.get(userId);
    const connection = entry?.connections.get(connectionId);
    if (!entry || !connection) {
        if (entry && !entry.connections.size && !entry.segment) users.delete(userId);
        return entry?.queue ?? Promise.resolve();
    }

    const wasCounting = countingConnection(entry) === connection;
    const at = silent && wasCounting ? connection.lastSeen : Date.now();
    entry.connections.delete(connectionId);
    reconcile(userId, entry, at);
    // Whatever connection takes over starts counting from this moment, not from the past.
    if (entry.segment && at < Date.now()) entry.segment.countedUntil = Math.max(entry.segment.countedUntil, Date.now());

    const done = entry.queue;
    done.then(() => {
        if (!entry.connections.size && users.get(userId) === entry && entry.queue === done) users.delete(userId);
    });
    return done;
}

// Periodic safety save, so a crash or restart loses only a few minutes.
function checkpointUsage() {
    const at = Date.now();
    return Promise.all(
        [...users].map(([userId, entry]) => {
            const connection = countingConnection(entry);
            if (!entry.segment || !connection) return entry.queue;
            // Count only up to the last moment the connection was heard.
            advance(entry.segment, Math.min(at, connection.lastSeen));
            return queueSave(userId, entry, entry.segment);
        }),
    );
}

function flushUsage() {
    const at = Date.now();
    return Promise.all(
        [...users].map(([userId, entry]) => {
            if (!entry.segment) return entry.queue;
            advance(entry.segment, at);
            return queueSave(userId, entry, entry.segment);
        }),
    );
}

function getOnlineUserIds() {
    return [...users].filter(([, entry]) => entry.connections.size).map(([userId]) => userId);
}

module.exports = {
    updateActivity,
    touchConnection,
    disconnectConnection,
    checkpointUsage,
    flushUsage,
    getOnlineUserIds,
};
