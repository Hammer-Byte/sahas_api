/**
 * Socket.IO endpoint for usage tracking. Tracking must never affect the rest of the API,
 * so every handler catches its own errors.
 */
const { Server } = require("socket.io");
const { logger } = require("sahas_utils");
const { getUserIdByActiveToken } = require("../db/usage");
const { getConfigByKey } = require("../db/configs");
const { USAGE_CHECKPOINT_INTERVAL_MS, USAGE_RATE_WINDOW_MS, USAGE_RATE_LIMIT } = require("../constants");
const { getDeviceDescriptionByFingerPrint } = require("../utils");
const { parseActivityMessage } = require("./usage_rules");
const { updateActivity, touchConnection, disconnectConnection, checkpointUsage, flushUsage } = require("./usage_tracker");

const STOP_SIGNALS = ["SIGINT", "SIGTERM"];

let usageSocket = null;
let checkpointTimer = null;

async function authenticateSocket(socket, next) {
    try {
        if ((await getConfigByKey("under_maintenance")) === "true") return next(new Error("maintenance"));
        const { token, device, opened_from } = socket.handshake.auth || {};
        const userId = token ? await getUserIdByActiveToken(String(token)) : null;
        if (!userId) return next(new Error("unauthorized"));
        socket.data.userId = userId;
        socket.data.device = device ? String(getDeviceDescriptionByFingerPrint(String(device))).slice(0, 256) : null;
        socket.data.opened_from = opened_from === "APP_ICON" ? "APP_ICON" : "BROWSER";
        return next();
    } catch (error) {
        logger.error(`usage socket auth: ${error}`);
        return next(new Error("unavailable"));
    }
}

function handleConnection(socket) {
    const { userId, device, opened_from } = socket.data;
    let windowStart = 0;
    let count = 0;

    socket.conn.on("heartbeat", () => touchConnection(userId, socket.id));

    socket.on("activity", (message) => {
        try {
            const at = Date.now();
            if (at - windowStart > USAGE_RATE_WINDOW_MS) {
                windowStart = at;
                count = 0;
            }
            if (++count > USAGE_RATE_LIMIT) return;

            const activity = parseActivityMessage(message);
            if (activity) updateActivity(userId, socket.id, activity, { device, opened_from });
        } catch (error) {
            logger.error(`usage activity: ${error}`);
        }
    });

    socket.on("disconnect", (reason) => {
        disconnectConnection(userId, socket.id, { silent: reason === "ping timeout" });
    });
}

async function closeUsageTracking() {
    if (!usageSocket) return;
    const closing = usageSocket;
    usageSocket = null;
    clearInterval(checkpointTimer);
    STOP_SIGNALS.forEach((signal) => process.removeListener(signal, stopOnSignal));
    await flushUsage();
    // Close the transport only. A "disconnect" message would stop browsers from ever reconnecting.
    closing.engine.close();
}

// Save running sessions before a deploy stops the process, then stop as usual.
function stopOnSignal(signal) {
    const timeout = new Promise((resolve) => setTimeout(resolve, 3000));
    Promise.race([closeUsageTracking(), timeout])
        .catch((error) => logger.error(`usage shutdown: ${error}`))
        .finally(() => process.kill(process.pid, signal));
}

function startUsageTracking(server) {
    // Set USAGE_TRACKING=off to switch tracking off without a code change.
    if (usageSocket || process.env.USAGE_TRACKING === "off") return;

    try {
        const origins = process.env.ALLOWED_CORS_ORIGINS ? process.env.ALLOWED_CORS_ORIGINS.split(",") : [];
        usageSocket = new Server(server, {
            path: "/socket.io/",
            serveClient: false,
            // WebSocket only: long-polling would put repeated requests back on the server.
            transports: ["websocket"],
            cors: { origin: origins },
            maxHttpBufferSize: 16 * 1024,
            // Browsers always send Origin on a WebSocket; refuse the ones CORS would refuse.
            allowRequest: (request, callback) => {
                const origin = request.headers.origin;
                callback(null, !origin || !origins.length || origins.includes(origin));
            },
        });

        usageSocket.use(authenticateSocket);
        usageSocket.on("connection", handleConnection);

        checkpointTimer = setInterval(() => checkpointUsage().catch((error) => logger.error(`usage checkpoint: ${error}`)), USAGE_CHECKPOINT_INTERVAL_MS);
        checkpointTimer.unref();
        STOP_SIGNALS.forEach((signal) => process.once(signal, stopOnSignal));

        logger.success("Usage tracking ready");
    } catch (error) {
        logger.error(`startUsageTracking: ${error}`);
    }
}

module.exports = { startUsageTracking, closeUsageTracking };
